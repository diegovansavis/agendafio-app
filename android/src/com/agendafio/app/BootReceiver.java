package com.agendafio.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** Religa o aviso de novos agendamentos quando o celular reinicia. */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        SharedPreferences p = ctx.getSharedPreferences(NotifyService.PREFS, Context.MODE_PRIVATE);
        String token = p.getString("token", null);
        if (token != null && !token.isEmpty()) {
            try { NotifyService.start(ctx); } catch (Exception ignored) {}
        }
    }
}
