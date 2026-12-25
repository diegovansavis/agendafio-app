package com.agendafio.app;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/** Aceitar/Recusar pela notificação: resolve no servidor, para o som
 *  em looping e abre o WhatsApp com a resposta pronta para o cliente,
 *  como no fluxo original (link wa.me, sem API paga). */
public class ResolveActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Aceitar/Recusar direto da tela bloqueada, sem desbloquear.
        if (android.os.Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        Intent in = getIntent();
        final String id = in.getStringExtra("id");
        final boolean accept = in.getBooleanExtra("accept", true);
        final String name = nz(in.getStringExtra("customer_name"), "Cliente");
        final String phone = nz(in.getStringExtra("customer_phone"), "").replaceAll("\\D", "");
        final String service = nz(in.getStringExtra("service_name"), "Serviço");
        final String date = brDate(nz(in.getStringExtra("date"), ""));
        final String time = nz(in.getStringExtra("time"), "");
        final String shop = nz(in.getStringExtra("barbershop_name"), "nossa barbearia");

        // Corta o som em looping NA HORA do toque, antes da rede. Se a
        // resolução falhar, a próxima conferência re-alerta (continua pendente).
        try {
            Intent s = new Intent(this, NotifyService.class)
                .setAction(NotifyService.ACTION_RESOLVED).putExtra("id", id);
            if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(s);
            else startService(s);
        } catch (Exception ignored) {}

        new Thread(() -> {
            boolean ok = false;
            try {
                SharedPreferences p = getSharedPreferences(NotifyService.PREFS, MODE_PRIVATE);
                String token = p.getString("token", null);
                HttpURLConnection c = (HttpURLConnection) new URL(
                    NotifyService.BASE + (accept ? "/api/appointments/" + id + "/status"
                                                  : "/api/appointments/" + id)).openConnection();
                c.setConnectTimeout(10000); c.setReadTimeout(15000);
                c.setRequestMethod(accept ? "PATCH" : "DELETE");
                if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
                if (accept) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream os = c.getOutputStream()) {
                        os.write("{\"status\":\"confirmed\"}".getBytes(StandardCharsets.UTF_8));
                    }
                }
                int code = c.getResponseCode();
                ok = code >= 200 && code < 300;
            } catch (Exception ignored) {}
            final boolean done = ok;
            runOnUiThread(() -> {
                if (!done) {
                    Toast.makeText(this, "Não consegui resolver agora. Abra o AgendaFio e tente pelo painel.", Toast.LENGTH_LONG).show();
                    finish();
                    return;
                }
                // Para o som em looping na hora (serviço remove da fila).
                try {
                    Intent s = new Intent(this, NotifyService.class)
                        .setAction(NotifyService.ACTION_RESOLVED).putExtra("id", id);
                    if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(s);
                    else startService(s);
                } catch (Exception ignored) {}
                Toast.makeText(this, accept ? "Agendamento aceito! ✅" : "Agendamento recusado.", Toast.LENGTH_SHORT).show();
                if (!phone.isEmpty()) {
                    String msg = accept
                        ? "Olá " + name + "! Seu agendamento na " + shop + " (" + service + ") para " + date + " às " + time + " foi confirmado! Te esperamos lá! ✂️"
                        : "Olá " + name + "! Aqui é da " + shop + ". Infelizmente não conseguiremos te atender no horário de " + date + " às " + time + ". Pedimos desculpas! Se quiser, escolha outro horário pelo nosso link de agendamento.";
                    try {
                        String digits = phone.startsWith("55") && phone.length() >= 12 ? phone : "55" + phone;
                        startActivity(new Intent(Intent.ACTION_VIEW,
                            Uri.parse("https://wa.me/" + digits + "?text=" + URLEncoder.encode(msg, "UTF-8"))));
                    } catch (Exception ignored) {}
                }
                finish();
            });
        }).start();
    }

    private static String nz(String s, String d) { return s == null || s.isEmpty() ? d : s; }

    private static String brDate(String d) {
        String[] p = d.split("-");
        return p.length == 3 ? p[2] + "/" + p[1] + "/" + p[0] : d;
    }
}
