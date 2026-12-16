package com.empibeats.studio.preview;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.widget.Toast;
import java.io.*;
import java.net.URL;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

/** The system document picker owns each grant. No broad storage access or public cache. */
final class StudioFiles {
    private static final int RECORDING=21, EXPORT=22;
    private final Activity host;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private ValueCallback<Uri[]> upload;
    private String pending;
    private boolean writing;
    private volatile HttpsURLConnection active;

    private final StudioMesh mesh;
    StudioFiles(Activity host,StudioMesh mesh) { this.host=host; this.mesh=mesh; }

    private void tell(String s) {
        if(!host.isDestroyed()) Toast.makeText(host,s,Toast.LENGTH_LONG).show();
    }
    boolean choose(ValueCallback<Uri[]> callback) {
        if(upload!=null || pending!=null) { callback.onReceiveValue(null); return true; }
        upload=callback;
        Intent picker=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("audio/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,false);
        try { host.startActivityForResult(picker,RECORDING); }
        catch(ActivityNotFoundException e) { cancelUpload(); tell("No audio picker available."); }
        return true;
    }
    void cancelUpload() {
        ValueCallback<Uri[]> callback=upload; upload=null;
        if(callback!=null) callback.onReceiveValue(null);
    }
    void request(String url) {
        String name=StudioRoute.filename(url);
        if(name==null) return;
        if(writing || pending!=null || upload!=null) { tell("Finish the current file first."); return; }
        pending=url;
        Intent picker=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(StudioRoute.type(name)).putExtra(Intent.EXTRA_TITLE,name);
        try { host.startActivityForResult(picker,EXPORT); }
        catch(ActivityNotFoundException e) { pending=null; tell("No file picker available."); }
    }
    boolean handle(int code,int result,Intent data) {
        Uri target=result==Activity.RESULT_OK && data!=null?data.getData():null;
        if(target!=null && !"content".equals(target.getScheme())) target=null;
        if(code==RECORDING) {
            ValueCallback<Uri[]> callback=upload; upload=null;
            if(callback!=null) callback.onReceiveValue(target==null?null:new Uri[]{target});
            return true;
        }
        if(code!=EXPORT) return false;
        String url=pending; pending=null;
        if(url==null || target==null) return true;
        // Only the exact allowlisted Studio URL gets its own session. No redirects.
        String cookies=CookieManager.getInstance().getCookie(url);
        if(cookies==null || cookies.isEmpty()) { tell("Sign in to Studio and try again."); return true; }
        final Uri destination=target;
        writing=true;
        tell("Saving from Studio…");
        worker.execute(()->{
            boolean ok=false;
            try { stream(url,destination,cookies); ok=true; }
            catch(IOException|RuntimeException ignored) { /* Never log a URL, cookie or recording. */ }
            finally {
                HttpsURLConnection c=active;
                active=null;
                if(c!=null) c.disconnect();
            }
            boolean complete=ok;
            host.runOnUiThread(()->{
                writing=false;
                tell(complete?"File saved.":"Save interrupted. Discard any partial file and try again.");
            });
        });
        return true;
    }
    private void stream(String url,Uri target,String cookies) throws IOException {
        String name=StudioRoute.filename(url);
        if(name==null) throw new IOException();
        HttpsURLConnection c=mesh.download(new URL(url));
        active=c;
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setConnectTimeout(15000); c.setReadTimeout(180000);
        c.setRequestProperty("Cookie",cookies); c.setRequestProperty("Accept-Encoding","identity");
        if(c.getResponseCode()!=200 || c.getContentType()==null ||
           !StudioRoute.type(name).equalsIgnoreCase(c.getContentType().split(";")[0].trim())) throw new IOException();
        long expected=c.getContentLengthLong();
        try(InputStream input=c.getInputStream(); OutputStream output=host.getContentResolver().openOutputStream(target,"wt")) {
            if(output==null) throw new IOException();
            StudioRoute.copy(input,output,expected);
        }
    }
    void destroy() {
        cancelUpload(); worker.shutdownNow();
        HttpsURLConnection c=active;
        if(c!=null) c.disconnect();
    }
}
