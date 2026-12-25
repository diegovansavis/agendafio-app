package com.agendafio.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Janela de Novo Agendamento por cima da tela bloqueada (full-screen
 *  intent, como uma ligação): acorda a tela, mostra cliente/serviço/dia/hora
 *  e Aceitar/Recusar cortam o som em looping NA HORA, sem desbloquear. */
public class AlertActivity extends Activity {
    private TextView details;
    private String id;
    private boolean resolving = false;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        showOverLockScreen();
        buildUi();
        bind(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        resolving = false;
        bind(intent);
    }

    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(64, 64, 64, 64);
        root.setBackgroundColor(Color.parseColor("#0B1220"));

        TextView title = new TextView(this);
        title.setText("✂️ Novo agendamento!");
        title.setTextColor(Color.WHITE);
        title.setTextSize(30);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        root.addView(title);

        details = new TextView(this);
        details.setTextColor(Color.parseColor("#CBD5E1"));
        details.setTextSize(20);
        details.setGravity(Gravity.CENTER);
        details.setPadding(0, 48, 0, 64);
        root.addView(details);

        Button accept = new Button(this);
        accept.setText("✅ Aceitar");
        accept.setTextSize(20);
        accept.setOnClickListener(v -> resolve(true));
        root.addView(accept, matchWrap(24));

        Button refuse = new Button(this);
        refuse.setText("❌ Recusar");
        refuse.setTextSize(20);
        refuse.setOnClickListener(v -> resolve(false));
        root.addView(refuse, matchWrap(24));

        Button open = new Button(this);
        open.setText("Abrir o AgendaFio");
        open.setTextSize(16);
        open.setOnClickListener(v -> {
            startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
            finish();
        });
        root.addView(open, matchWrap(48));

        setContentView(root);
    }

    private LinearLayout.LayoutParams matchWrap(int topMargin) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = topMargin;
        return lp;
    }

    private void bind(Intent in) {
        id = in.getStringExtra("id");
        String name = nz(in.getStringExtra("customer_name"), "Cliente");
        String service = nz(in.getStringExtra("service_name"), "Serviço");
        String date = brDate(nz(in.getStringExtra("date"), ""));
        String time = nz(in.getStringExtra("time"), "");
        details.setText(name + "\n" + service + "\n" + date + " às " + time
            + "\n\nAceite ou recuse para parar o som.");
    }

    private void resolve(boolean accept) {
        if (resolving) return;
        resolving = true;
        // Corta o som em looping já, antes de qualquer rede.
        stopSoundNow();
        Intent in = getIntent();
        Intent r = new Intent(this, ResolveActivity.class)
            .setAction(accept ? NotifyService.ACTION_ACCEPT : NotifyService.ACTION_REFUSE)
            .putExtra("id", id)
            .putExtra("accept", accept)
            .putExtra("customer_name", in.getStringExtra("customer_name"))
            .putExtra("customer_phone", in.getStringExtra("customer_phone"))
            .putExtra("service_name", in.getStringExtra("service_name"))
            .putExtra("date", in.getStringExtra("date"))
            .putExtra("time", in.getStringExtra("time"))
            .putExtra("barbershop_name", in.getStringExtra("barbershop_name"));
        startActivity(r);
        finish();
    }

    private void stopSoundNow() {
        try {
            Intent s = new Intent(this, NotifyService.class)
                .setAction(NotifyService.ACTION_RESOLVED).putExtra("id", id);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(s);
            else startService(s);
        } catch (Exception ignored) {}
    }

    private static String nz(String s, String d) { return s == null || s.isEmpty() ? d : s; }

    private static String brDate(String d) {
        String[] p = d.split("-");
        return p.length == 3 ? p[2] + "/" + p[1] + "/" + p[0] : d;
    }
}
