package com.agendafio.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.PowerManager;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String BASE = "https://agendafio.diegovansaviscabal.workers.dev";
    private WebView web;
    // Igual ao ConfirmAí, Boy!: sem supressão "uma vez por versão" — toda
    // abertura com versão nova disponível mostra o aviso, até atualizar.
    // O guard abaixo só evita dois diálogos empilhados (onCreate + onResume).
    private boolean updateDialogShowing = false;
    private boolean permDialogShowing = false;
    private long lastUpdateCheckMs = 0;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(-1, -1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setUserAgentString(s.getUserAgentString() + " AgendaFioAndroid/1.0");
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebChromeClient(new WebChromeClient() {
            // window.open (ex.: botão WhatsApp wa.me do painel) abre fora do app.
            @Override public boolean onCreateWindow(WebView view, boolean isDialog,
                    boolean isUserGesture, android.os.Message resultMsg) {
                WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                        if (!url.startsWith(BASE)) {
                            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                            catch (Exception ignored) {}
                        }
                        return true;
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith(BASE)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
                return true;
            }
        });
        web.addJavascriptInterface(new NativeBridge(), "AgendaFioNative");
        setContentView(web);
        if (!showTutorialIfFirstTime()) askPermissions();
        if (saved != null) web.restoreState(saved);
        else web.loadUrl(BASE + "/dashboardcelular.html");
        checkUpdate();
    }

    /** Ponte do painel: guarda a sessão para o aviso de novos agendamentos. */
    public class NativeBridge {
        @JavascriptInterface public void setSession(String token, String userId) {
            if (token == null || token.isEmpty()) return;
            SharedPreferences p = getSharedPreferences(NotifyService.PREFS, MODE_PRIVATE);
            if (!token.equals(p.getString("token", null)))
                p.edit().putString("token", token).putString("userId", userId).remove("lastCheck").remove("proNotifyKey").remove("proNotifyDay").apply();
            runOnUiThread(() -> { try { NotifyService.start(MainActivity.this); } catch (Exception ignored) {} });
        }
        @JavascriptInterface public void clearSession() {
            getSharedPreferences(NotifyService.PREFS, MODE_PRIVATE).edit().clear().apply();
            try { getSystemService(android.app.NotificationManager.class).cancel(NotifyService.NOTIF_PRO); } catch (Exception ignored) {}
            stopService(new Intent(MainActivity.this, NotifyService.class));
        }
        @JavascriptInterface public void checkNow() {
            runOnUiThread(() -> { try { NotifyService.start(MainActivity.this); } catch (Exception ignored) {} });
        }
        @JavascriptInterface public void resolved(String id) {
            // Aceitar/recusar na janela do painel para o som em looping já.
            try {
                Intent i = new Intent(MainActivity.this, NotifyService.class)
                    .setAction(NotifyService.ACTION_RESOLVED).putExtra("id", id);
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
            } catch (Exception ignored) {}
        }
        @JavascriptInterface public boolean isApp() { return true; }
        @JavascriptInterface public int getVersionCode() { return installedCode(); }
        @JavascriptInterface public String getVersionName() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (Exception e) { return ""; }
        }
    }

    /** Dica curta por marca: o caminho da bateria muda no Samsung,
     *  Motorola, Xiaomi/POCO/Redmi e no Android genérico. */
    private String dicaBateria() {
        String marca = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase();
        if (marca.contains("samsung")) return " No Samsung, marque \"Sem restrições\" e tire o AgendaFio de \"Aplicativos em suspensão\".";
        if (marca.contains("motorola") || marca.contains("moto")) return " No Motorola, marque \"Sem restrições\" (em alguns, \"Não otimizar\").";
        if (marca.contains("xiaomi") || marca.contains("redmi") || marca.contains("poco")) return " No Xiaomi/POCO/Redmi, marque \"Nenhuma restrição\" e ligue \"Início automático\" se o aviso atrasar.";
        return " Marque \"Sem restrições\" para o aviso não atrasar.";
    }

    /** Primeiros passos na primeira abertura: um item por vez, ✅ ao liberar,
     *  login só com tudo pronto. Não bloqueia as Configurações. */
    private boolean showTutorialIfFirstTime() {
        SharedPreferences ui = getSharedPreferences("agendafio_ui", MODE_PRIVATE);
        if (ui.getBoolean("tutorialSeen", false)) return false;
        ui.edit().putBoolean("tutorialSeen", true).apply();
        permDialogShowing = true;
        new AlertDialog.Builder(this)
            .setTitle("Bem-vindo ao AgendaFio ✂️")
            .setMessage(
                "1. Entre com a conta da sua barbearia.\n\n" +
                "2. Compartilhe seu link de agendamento com os clientes.\n\n" +
                "3. Novo agendamento toca em looping, mesmo bloqueado, " +
                "até você Aceitar ou Recusar.\n\n" +
                "Nas próximas telas deixe notificações e bateria " +
                "sem restrições."
            )
            .setCancelable(false)
            .setPositiveButton("Entendi", new android.content.DialogInterface.OnClickListener() {
                public void onClick(android.content.DialogInterface d, int w) {
                    permDialogShowing = false; askPermissions();
                }
            })
            .show();
        return true;
    }

    private void askPermissions() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7);
        SharedPreferences p = getSharedPreferences(NotifyService.PREFS, MODE_PRIVATE);
        PowerManager pm = getSystemService(PowerManager.class);
        android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
        boolean notifOff = Build.VERSION.SDK_INT >= 33 &&
            (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
             || (nm != null && !nm.areNotificationsEnabled()));
        if (notifOff && !permDialogShowing) {
            permDialogShowing = true;
            new AlertDialog.Builder(this)
                .setTitle("Ative as notificações")
                .setMessage("Sem notificações, o AgendaFio não avisa de agendamento novo. Toque em Ativar e permita.")
                .setPositiveButton("Ativar", (d, w) -> {
                    permDialogShowing = false;
                    try {
                        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                        startActivity(i);
                    } catch (Exception e) {
                        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7);
                    }
                })
                .setNegativeButton("Depois", (d, w) -> permDialogShowing = false)
                .setOnCancelListener(d -> permDialogShowing = false).show();
            return;
        }
        // Android 14+: mostrar o novo agendamento por cima da tela bloqueada
        // (como uma ligação) precisa dessa permissão liberada pelo usuário.
        if (!permDialogShowing && Build.VERSION.SDK_INT >= 34 && nm != null
                && !nm.canUseFullScreenIntent()) {
            permDialogShowing = true;
            new AlertDialog.Builder(this)
                .setTitle("Aviso na tela bloqueada")
                .setMessage("Para o novo agendamento aparecer na tela mesmo com o celular bloqueado, igual a uma ligação, permita as notificações em tela cheia do AgendaFio na próxima tela.")
                .setPositiveButton("Permitir", (d, w) -> {
                    permDialogShowing = false;
                    try {
                        Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Exception e) {
                        try {
                            startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                        } catch (Exception ignored) {}
                    }
                })
                .setNegativeButton("Depois", (d, w) -> permDialogShowing = false)
                .setOnCancelListener(d -> permDialogShowing = false).show();
            return;
        }
        if (!permDialogShowing && pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
            permDialogShowing = true;
            new AlertDialog.Builder(this)
                .setTitle("Não perder nenhum agendamento")
                .setMessage("Para o AgendaFio avisar com som mesmo fechado, permita bateria sem restrições na próxima tela." + dicaBateria())
                .setPositiveButton("Permitir", (d, w) -> {
                    permDialogShowing = false;
                    try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
                })
                .setNegativeButton("Depois", (d, w) -> permDialogShowing = false)
                .setOnCancelListener(d -> permDialogShowing = false).show();
        }
        String token = p.getString("token", null);
        if (token != null && !token.isEmpty()) {
            try { NotifyService.start(this); } catch (Exception ignored) {}
        }
    }

    @Override protected void onPause() {
        // Economia de bateria: painel (timers, robozinho, espera da tela)
        // dorme junto com o app; quem vigia agendamento é o NotifyService.
        try { if (web != null) web.onPause(); } catch (Exception ignored) {}
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        try { if (web != null) web.onResume(); } catch (Exception ignored) {}
        // Voltar ao app religa o aviso de agendamentos e confere permissões.
        try { askPermissions(); } catch (Exception ignored) {}
        // Fechar e reabrir pelos recentes não passa pelo onCreate: conferir
        // a atualização também ao voltar para o app.
        checkUpdate();
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    private int installedCode() {
        try { PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? (int) p.getLongVersionCode() : p.versionCode;
        } catch (Exception e) { return 1; }
    }

    private void checkUpdate() {
        if (updateDialogShowing) return;
        // Voltar ao app toda hora (ex.: retorno do WhatsApp) não precisa
        // conferir de novo: no máximo 1x a cada 6h por esta via. A abertura
        // do app (onCreate) zera o relógio e confere sempre.
        long nowMs = System.currentTimeMillis();
        if (nowMs - lastUpdateCheckMs < 6 * 3600_000L) return;
        lastUpdateCheckMs = nowMs;
        new Thread(() -> {
            try {
                // Cache-buster: nenhum cache (CDN/WebView) pode segurar versão velha.
                HttpURLConnection c = (HttpURLConnection) new URL(
                    BASE + "/version.json?t=" + System.currentTimeMillis()).openConnection();
                c.setUseCaches(false);
                c.setRequestProperty("Cache-Control", "no-cache");
                c.setRequestProperty("User-Agent", "AgendaFio-Android/" + installedCode());
                c.setConnectTimeout(8000); c.setReadTimeout(8000);
                if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
                StringBuilder sb = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                    String line; while ((line = r.readLine()) != null) sb.append(line);
                }
                JSONObject j = new JSONObject(sb.toString());
                int remote = j.optInt("versionCode", 0);
                String apkUrl = j.optString("apkUrl", "");
                if (remote <= installedCode() || apkUrl.isEmpty()) return;
                String notes = j.optString("notes", "");
                runOnUiThread(() -> {
                    if (isFinishing() || updateDialogShowing) return;
                    updateDialogShowing = true;
                    new AlertDialog.Builder(this)
                        .setTitle("Atualização do AgendaFio")
                        .setMessage("Tem versão nova do aplicativo. " + notes + " Toque em Atualizar agora pra continuar usando o AgendaFio. O Android vai pedir sua confirmação.")
                        .setCancelable(false)
                        .setPositiveButton("Atualizar agora", (d, w) -> { updateDialogShowing = false; download(apkUrl); })
                        .show();
                });
            } catch (Exception e) {
                logUpdateError(e);
            }
        }).start();
    }

    /** Falha na checagem de atualização vai para os logs do painel admin. */
    private void logUpdateError(Exception e) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(BASE + "/api/logs/client").openConnection();
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json");
            c.setConnectTimeout(5000); c.setReadTimeout(5000); c.setDoOutput(true);
            String body = new JSONObject()
                .put("source", "apk")
                .put("where", "checkUpdate v" + installedCode())
                .put("message", "Falha ao conferir atualização: " + e)
                .put("context", "").toString();
            try (java.io.OutputStream out = c.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            c.getResponseCode();
        } catch (Exception ignored) {}
    }

    private void download(String apkUrl) {
        Toast.makeText(this, "Baixando atualização…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try {
                File dir = new File(getCacheDir(), "updates"); if (!dir.exists()) dir.mkdirs();
                File apk = new File(dir, "AgendaFio.apk");
                HttpURLConnection c = (HttpURLConnection) new URL(apkUrl).openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(60000); c.setInstanceFollowRedirects(true);
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                runOnUiThread(() -> install(apk));
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this, "Não consegui baixar a atualização.", Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private void install(File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Permita instalar aplicativos por aqui para concluir a atualização.", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(ApkFileProvider.uriForFile(this, apk), "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
    }
}
