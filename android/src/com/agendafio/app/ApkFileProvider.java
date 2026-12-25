package com.agendafio.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * FileProvider simples (sem dependência AndroidX): compartilha arquivos do
 * cache interno (APK de atualização e foto da comanda) com outros apps
 * usando URI content:// com permissão temporária.
 */
public class ApkFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.agendafio.app.fileprovider";

    public static Uri uriForFile(Context context, File file) {
        String cache = context.getCacheDir().getAbsolutePath();
        String path = file.getAbsolutePath();
        String rel = path.startsWith(cache) ? path.substring(cache.length()) : "/" + file.getName();
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .path("/cache" + rel)
                .build();
    }

    private File fileForUri(Uri uri) {
        String path = uri.getPath(); // /cache/updates/AgendaFio.apk
        if (path == null || !path.startsWith("/cache/")) return null;
        File f = new File(getContext().getCacheDir(), path.substring("/cache/".length()));
        // Nunca sair do cache interno.
        try {
            String canon = f.getCanonicalPath();
            String cacheCanon = getContext().getCacheDir().getCanonicalPath();
            if (!canon.startsWith(cacheCanon)) return null;
        } catch (Exception e) {
            return null;
        }
        return f;
    }

    @Override
    public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = fileForUri(uri);
        if (f == null || !f.exists()) throw new FileNotFoundException(uri.toString());
        int m = mode.contains("w")
                ? ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE
                        | ParcelFileDescriptor.MODE_TRUNCATE
                : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(f, m);
    }

    @Override
    public String getType(Uri uri) {
        String p = uri.getPath() == null ? "" : uri.getPath().toLowerCase();
        if (p.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
