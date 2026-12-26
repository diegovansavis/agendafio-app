package com.agendafio.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Segundo plano: consulta agendamentos pendentes; ao chegar um novo,
 *  toca mensagempush.mp3 EM LOOPING + vibra até o barbeiro Aceitar
 *  (status confirmed) ou Recusar (apaga), como no fluxo original. */
public class NotifyService extends Service {
    static final String BASE = "https://agendafio.diegovansaviscabal.workers.dev";
    static final String PREFS = "agendafio";
    static final String ACTION_ACCEPT = "com.agendafio.app.ACCEPT";
    static final String ACTION_REFUSE = "com.agendafio.app.REFUSE";
    static final String ACTION_RESOLVED = "com.agendafio.app.RESOLVED";
    static final String ACTION_CHECK = "com.agendafio.app.CHECK";
    // v3: canal novo para valer a visibilidade pública na tela bloqueada
    // (canal já criado no aparelho não aceita mudar esses ajustes).
    private static final String CH_ALERT = "novos_agendamentos_v3";
    private static final String CH_STATUS = "agenda_ativo";
    // Lembrete de vencimento do PRO: toque comum de notificação do próprio
    // celular (NÃO é som em looping — looping é só para novo agendamento).
    private static final String CH_PRO = "vencimento_pro";
    static final int NOTIF_PRO = 777001;
    // Espera longa (mesmo princípio do Realtime do original): conexão
    // permanente, servidor responde na hora que agendar. Timer de consulta
    // é congelado pelo Android/HyperOS com a tela bloqueada = atraso.
    private volatile boolean running = false;
    private Thread waitThread;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, JSONObject> pending = new ConcurrentHashMap<>();
    private MediaPlayer player;
    private int prevAlarmVolume = -1; // volume do alarme antes do aviso (restaurar ao parar)
    private Vibrator vibrator;
    private PowerManager.WakeLock wakeLock;
    private long lastLogMs = 0;
    private long lastPlanCheckMs = 0;

    static void start(Context ctx) {
        Intent i = new Intent(ctx, NotifyService.class);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        createChannels();
        Notification n = statusNotification();
        if (Build.VERSION.SDK_INT >= 34)
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else if (Build.VERSION.SDK_INT >= 29)
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
        if (intent != null && intent.getAction() != null) {
            String id = intent.getStringExtra("id");
            if (id != null && ACTION_RESOLVED.equals(intent.getAction())) {
                pending.remove(id);
                getSystemService(NotificationManager.class).cancel(notifId(id));
                if (pending.isEmpty()) stopAlert();
            }
        }
        checkPlanNow();
        if (!running) {
            running = true;
            waitThread = new Thread(this::waitLoop, "agendafio-espera");
            waitThread.start();
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        running = false;
        if (waitThread != null) waitThread.interrupt();
        handler.removeCallbacksAndMessages(null); stopAlert();
        super.onDestroy();
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH_ALERT) == null) {
            NotificationChannel ch = new NotificationChannel(CH_ALERT, "Novos agendamentos", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Toca em looping até aceitar ou recusar o agendamento");
            ch.setSound(null, null); // som é do MediaPlayer em loop, não do canal
            ch.enableVibration(false);
            ch.setBypassDnd(true);
            // Texto completo visível na tela bloqueada, sem desbloquear.
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CH_PRO) == null) {
            NotificationChannel ch = new NotificationChannel(CH_PRO, "Vencimento do PRO", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Lembrete com o toque de notificação do celular quando o PRO está vencendo ou vencido");
            // Som padrão de notificação do aparelho (Samsung, Motorola, POCO...).
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            ch.enableVibration(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CH_STATUS) == null) {
            NotificationChannel ch = new NotificationChannel(CH_STATUS, "AgendaFio ativo", NotificationManager.IMPORTANCE_MIN);
            ch.setDescription("Mostra que o aviso de novos agendamentos está ligado");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent actionIntent(String action, JSONObject a) {
        String id = a.optString("id");
        Intent i = new Intent(this, ResolveActivity.class).setAction(action)
            .putExtra("id", id)
            .putExtra("accept", ACTION_ACCEPT.equals(action))
            .putExtra("customer_name", a.optString("customer_name", ""))
            .putExtra("customer_phone", a.optString("customer_phone", ""))
            .putExtra("service_name", a.optString("service_name", ""))
            .putExtra("date", a.optString("date", ""))
            .putExtra("time", a.optString("time", ""))
            .putExtra("barbershop_name", a.optString("barbershop_name", ""))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, (action + id).hashCode(), i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification statusNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CH_STATUS) : new Notification.Builder(this);
        return b.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("AgendaFio ativo")
            .setContentText("Avisando quando um cliente agendar")
            .setContentIntent(openApp()).setOngoing(true).build();
    }

    /** Conexão permanente de espera ECONÔMICA (1.2): o servidor segura a
     *  resposta por até 150s e devolve NA HORA que um cliente agendar (ou
     *  resolver) — o pacote que chega acorda o aparelho sozinho, sem trava
     *  de CPU/Wi-Fi permanente (era o vilão da bateria: CPU nunca dormia e
     *  o Wi-Fi ficava em potência máxima 24h, reconectando a cada 25s).
     *  Erro de rede: espera crescente (5s até 2min) em vez de martelar. */
    private void waitLoop() {
        long backoffMs = 5000;
        while (running) {
            SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
            String token = p.getString("token", null);
            if (token == null || token.isEmpty()) {
                // Sem sessão não há o que vigiar: encerra em vez de acordar
                // de 5 em 5s para sempre. O login religa o serviço.
                running = false;
                handler.post(this::stopSelf);
                return;
            }
            try {
                String known = String.join(",", pending.keySet());
                String path = "/api/barber/wait-appointments?wait=150&known=" + Uri.encode(known);
                JSONObject j = new JSONObject(httpWait(path, token));
                backoffMs = 5000;
                JSONArray list = j.optJSONArray("appointments");
                Map<String, JSONObject> fresh = new LinkedHashMap<>();
                if (list != null) for (int i = 0; i < list.length(); i++) {
                    JSONObject a = list.getJSONObject(i);
                    fresh.put(a.optString("id"), a);
                }
                JSONObject planInfo = j.optJSONObject("planInfo");
                handler.post(() -> { syncPending(fresh); checkPlanReminder(planInfo); });
            } catch (Exception e) {
                if (!running) return;
                logFailure(e);
                try { Thread.sleep(backoffMs); } catch (InterruptedException ie) { return; }
                backoffMs = Math.min(backoffMs * 2, 120_000);
            }
        }
    }

    private String httpWait(String path, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(180000); // servidor segura até 150s; resposta vem na hora se agendar
        c.setRequestProperty("Connection", "keep-alive"); // reaproveita a conexão/TLS
        c.setRequestMethod("GET");
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("User-Agent", "AgendaFio-Android/15");
        int code = c.getResponseCode();
        if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line; while ((line = r.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    private String http(String method, String path, String token, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        c.setConnectTimeout(10000); c.setReadTimeout(15000);
        c.setRequestMethod(method);
        if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
        }
        int code = c.getResponseCode();
        if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line; while ((line = r.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    /** Falha da consulta vai para os logs do painel admin (no máx. 1 a cada 10 min). */
    private void logFailure(Exception e) {
        long now = System.currentTimeMillis();
        if (now - lastLogMs < 600_000) return;
        lastLogMs = now;
        try {
            String body = new JSONObject().put("source", "apk")
                .put("where", "NotifyService poll")
                .put("message", "Falha ao consultar agendamentos pendentes: " + e)
                .put("context", "").toString();
            http("POST", "/api/logs/client", null, body);
        } catch (Exception ignored) {}
    }

    // Android 15: limite de tempo do FGS dataSync — parar limpo em vez de travar.
    public void onTimeout(int startId, int fgsType) {
        // Não deveria acontecer com specialUse; se o sistema derrubar, religa.
        logFailure(new Exception("FGS timeout type=" + fgsType));
        try { start(this); } catch (Exception ignored) {}
    }


    /** Consulta imediata do plano ao abrir/voltar ao app (a espera longa pode
     *  segurar a resposta por até ~25s; o lembrete não precisa esperar). */
    private void checkPlanNow() {
        long now = System.currentTimeMillis();
        if (now - lastPlanCheckMs < 60_000) return; // a espera longa já traz o plano
        lastPlanCheckMs = now;
        new Thread(() -> {
            try {
                SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
                String token = p.getString("token", null);
                if (token == null || token.isEmpty()) return;
                JSONObject j = new JSONObject(http("GET", "/api/barber/new-appointments", token, null));
                JSONObject planInfo = j.optJSONObject("planInfo");
                handler.post(() -> checkPlanReminder(planInfo));
            } catch (Exception ignored) {}
        }, "agendafio-plano").start();
    }

    private long parseIso(String iso) {
        if (iso == null || iso.isEmpty()) return 0;
        String[] patterns = {"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'"};
        for (String pat : patterns) {
            try {
                SimpleDateFormat f = new SimpleDateFormat(pat, Locale.US);
                f.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date d = f.parse(iso);
                if (d != null) return d.getTime();
            } catch (Exception ignored) {}
        }
        return 0;
    }

    /** Lembrete de vencimento: notificação fixa (fica até pagar) com UM toque
     *  comum de notificação do celular, no máximo uma vez por dia (e quando
     *  a situação piora: faltam menos dias ou venceu). Pagou/renovou (mais
     *  de 5 dias), a notificação some sozinha. Sem som em looping aqui. */
    private void checkPlanReminder(JSONObject planInfo) {
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
            if (planInfo == null) return;
            long expires = parseIso(planInfo.optString("expires_at", ""));
            if (expires == 0) return;
            long daysLeft = (long) Math.ceil((expires - System.currentTimeMillis()) / 86400000.0);
            if (daysLeft > 5) {
                nm.cancel(NOTIF_PRO);
                p.edit().remove("proNotifyKey").remove("proNotifyDay").apply();
                return;
            }
            boolean pro = "pro".equals(planInfo.optString("plan", "free"));
            String title, body;
            if (daysLeft <= 0) {
                title = pro ? "⚠️ Seu PRO venceu" : "⚠️ Seu teste grátis acabou";
                body = (pro ? "Renove o PRO" : "Assine o PRO")
                    + " por R$ 19,90 (30 dias, Pix ou cartão) para continuar usando o AgendaFio. Toque para renovar.";
            } else if (daysLeft == 1) {
                title = pro ? "⚠️ Seu PRO vence amanhã" : "⚠️ Seu teste grátis acaba amanhã";
                body = "Renove por mais 30 dias no Pix ou cartão (R$ 19,90) para não ficar sem o AgendaFio. Toque para renovar.";
            } else {
                title = pro ? "⚠️ Seu PRO vence em " + daysLeft + " dias"
                            : "⚠️ Seu teste grátis acaba em " + daysLeft + " dias";
                body = "Renove por mais 30 dias no Pix ou cartão (R$ 19,90) para não ficar sem o AgendaFio. Toque para renovar.";
            }
            // Versão do app na chave: atualizou o app, o lembrete dispara
            // de novo ao abrir (bom para testar e para não passar batido).
            int vc = 0;
            try { vc = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; } catch (Exception ignored) {}
            String key = vc + "|" + planInfo.optString("plan", "") + "|" + planInfo.optString("expires_at", "")
                + "|" + (daysLeft <= 0 ? "vencido" : String.valueOf(daysLeft));
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            boolean shouldAlert = !key.equals(p.getString("proNotifyKey", ""))
                || !today.equals(p.getString("proNotifyDay", ""));
            if (!shouldAlert) return; // já avisou hoje: sem repetir o toque
            p.edit().putString("proNotifyKey", key).putString("proNotifyDay", today).apply();

            Notification.Builder pub = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CH_PRO) : new Notification.Builder(this);
            Notification publicVersion = pub.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title).setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body)).build();
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CH_PRO) : new Notification.Builder(this);
            b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title).setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(openApp())
                .setOngoing(true).setAutoCancel(false) // fica até pagar
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setPriority(Notification.PRIORITY_HIGH)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setPublicVersion(publicVersion)
                .addAction(new Notification.Action.Builder(null,
                    (pro ? "Renovar PRO" : "Assinar PRO") + " — R$ 19,90", openApp()).build());
            if (Build.VERSION.SDK_INT < 26) {
                b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION));
                b.setVibrate(new long[]{0, 250, 150, 250});
            }
            nm.notify(NOTIF_PRO, b.build());
        } catch (Exception ignored) {}
    }

    /** Sincroniza fila: novos entram e alertam; resolvidos em outro lugar saem. */
    private void syncPending(Map<String, JSONObject> fresh) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        List<String> gone = new ArrayList<>();
        for (String id : new ArrayList<>(pending.keySet())) if (!fresh.containsKey(id)) gone.add(id);
        for (String id : gone) { pending.remove(id); nm.cancel(notifId(id)); }
        boolean added = false;
        for (Map.Entry<String, JSONObject> e : fresh.entrySet()) {
            if (!pending.containsKey(e.getKey())) { pending.put(e.getKey(), e.getValue()); notifyNew(e.getValue()); added = true; }
        }
        if (pending.isEmpty()) stopAlert();
        else if (added || player == null) startAlert();
    }


    private int notifId(String id) { return 1000 + Math.abs(id.hashCode() % 100000); }

    /** Tela cheia por cima do bloqueio, como uma ligação (full-screen intent). */
    private PendingIntent fullScreenIntent(JSONObject a) {
        String id = a.optString("id");
        Intent i = new Intent(this, AlertActivity.class)
            .putExtra("id", id)
            .putExtra("customer_name", a.optString("customer_name", ""))
            .putExtra("customer_phone", a.optString("customer_phone", ""))
            .putExtra("service_name", a.optString("service_name", ""))
            .putExtra("date", a.optString("date", ""))
            .putExtra("time", a.optString("time", ""))
            .putExtra("barbershop_name", a.optString("barbershop_name", ""))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, ("full" + id).hashCode(), i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Acorda a tela na hora, mesmo se o full-screen intent estiver desligado. */
    @SuppressWarnings("deprecation")
    private void wakeScreen() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            PowerManager.WakeLock wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "agendafio:tela");
            wl.acquire(15_000);
        } catch (Exception ignored) {}
    }

    private void notifyNew(JSONObject a) {
        String id = a.optString("id");
        String cliente = a.optString("customer_name", "Cliente");
        String servico = a.optString("service_name", "Serviço");
        String data = a.optString("date", "");
        String[] parts = data.split("-");
        if (parts.length == 3) data = parts[2] + "/" + parts[1] + "/" + parts[0];
        String texto = cliente + " • " + servico + " • " + data + " às " + a.optString("time", "");
        wakeScreen();
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CH_ALERT) : new Notification.Builder(this);
        // Versão pública: o que aparece por escrito na tela bloqueada.
        Notification.Builder pub = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CH_ALERT) : new Notification.Builder(this);
        Notification publicVersion = pub.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Novo agendamento! ✂️")
            .setContentText(texto)
            .setStyle(new Notification.BigTextStyle().bigText(texto + "\nAceite ou recuse para parar o som."))
            .build();
        Notification n = b.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Novo agendamento! ✂️")
            .setContentText(texto)
            .setStyle(new Notification.BigTextStyle().bigText(texto + "\nAceite ou recuse para parar o som."))
            .setContentIntent(fullScreenIntent(a))
            .setFullScreenIntent(fullScreenIntent(a), true)
            .setOngoing(true).setAutoCancel(false)
            .setCategory(Notification.CATEGORY_CALL)
            .setPriority(Notification.PRIORITY_MAX)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPublicVersion(publicVersion)
            .addAction(new Notification.Action.Builder(null, "✅ Aceitar", actionIntent(ACTION_ACCEPT, a)).build())
            .addAction(new Notification.Action.Builder(null, "❌ Recusar", actionIntent(ACTION_REFUSE, a)).build())
            .build();
        n.flags |= Notification.FLAG_INSISTENT;
        getSystemService(NotificationManager.class).notify(notifId(id), n);
    }

    private void startAlert() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "agendafio:alerta");
            }
            if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire(30 * 60 * 1000L);
        } catch (Exception ignored) {}
        // Volume do alarme no MÁXIMO antes de tocar: canal de alarme já fura
        // o silencioso, mas segue o volume do alarme do aparelho — se estiver
        // baixo, o barbeiro não escuta. Guarda o anterior e restaura ao parar.
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (prevAlarmVolume < 0)
                    prevAlarmVolume = am.getStreamVolume(AudioManager.STREAM_ALARM);
                am.setStreamVolume(AudioManager.STREAM_ALARM,
                    am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
            }
        } catch (Exception ignored) {}
        try {
            if (player == null) {
                player = MediaPlayer.create(this, R.raw.mensagempush);
                if (player != null) {
                    player.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                    player.setLooping(true);
                    player.setVolume(1f, 1f);
                }
            }
            if (player != null && !player.isPlaying()) player.start();
        } catch (Exception ignored) {}
        try {
            if (vibrator == null) vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null) {
                long[] pattern = {0, 400, 200, 400, 1000};
                if (Build.VERSION.SDK_INT >= 26)
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                else vibrator.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {}
    }

    private void stopAlert() {
        try { if (player != null) { player.stop(); player.release(); } } catch (Exception ignored) {}
        player = null;
        // Som e vibração param juntos; volume do alarme volta ao que era.
        if (prevAlarmVolume >= 0) {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am != null) am.setStreamVolume(AudioManager.STREAM_ALARM, prevAlarmVolume, 0);
            } catch (Exception ignored) {}
            prevAlarmVolume = -1;
        }
        try { if (vibrator != null) vibrator.cancel(); } catch (Exception ignored) {}
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
    }
}
