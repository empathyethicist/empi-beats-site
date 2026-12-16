package com.empibeats.studio.preview;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;
import java.io.*;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** Route only Studio through the owner's mesh. Keep the HTTPS origin, the
 * platform trust store and the existing account checks on either path. */
final class StudioMesh {
    private static final String HOST="studio.empibeats.com";
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ConnectivityManager manager;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final String phone, node;
    private final Proxy proxy;
    private final boolean supported;
    private boolean watching,desired,applying,installed,checking;
    private volatile boolean closed;
    private int generation;
    private Runnable initial;
    private volatile boolean direct;
    private final Runnable retry=()->refresh();
    private final Runnable startPage=()->{
        Runnable ready=initial; initial=null;
        if(ready!=null && !closed) ready.run();
    };
    private final ConnectivityManager.NetworkCallback changes=new ConnectivityManager.NetworkCallback(){
        private void changed() { main.removeCallbacks(retry); main.postDelayed(retry,200); }
        @Override public void onAvailable(Network n) { changed(); }
        @Override public void onLost(Network n) { changed(); }
        @Override public void onLinkPropertiesChanged(Network n,LinkProperties p) { changed(); }
    };

    StudioMesh(Context context) {
        manager=context.getSystemService(ConnectivityManager.class);
        String own="",address="";
        try(BufferedReader in=new BufferedReader(new InputStreamReader(context.getAssets().open("mesh.txt"),"UTF-8"))) {
            own=in.readLine();address=in.readLine();
        } catch(IOException ignored) {}
        phone=own;
        node=address;
        proxy=StudioRoute.meshPair(own,address)?
            new Proxy(Proxy.Type.HTTP,new InetSocketAddress(node,18443)):null;
        boolean available=false;
        try {
            available=proxy!=null && manager!=null &&
                WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS);
        } catch(RuntimeException ignored) {}
        supported=available;
    }

    private boolean onMesh() {
        if(!supported || closed) return false;
        try {
            Network n=manager.getActiveNetwork();
            if(n==null) return false;
            NetworkCapabilities caps=manager.getNetworkCapabilities(n);
            if(caps==null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return false;
            LinkProperties props=manager.getLinkProperties(n);
            if(props!=null) for(LinkAddress ip:props.getLinkAddresses())
                if(phone.equals(ip.getAddress().getHostAddress())) return true;
        } catch(RuntimeException ignored) {}
        return false;
    }
    private boolean healthy() {
        HttpsURLConnection c=null;
        try {
            // No cookie, account or body. Keep normal certificate and hostname validation.
            c=(HttpsURLConnection)new URL(StudioRoute.ORIGIN+"/.well-known/empi-mesh").openConnection(proxy);
            c.setInstanceFollowRedirects(false); c.setUseCaches(false);
            c.setConnectTimeout(1200);c.setReadTimeout(1500);
            c.setRequestProperty("Connection","close");
            return c.getResponseCode()==204 && "mesh".equals(c.getHeaderField("X-Empi-Route"));
        } catch(IOException|RuntimeException ignored) { return false; }
        finally { if(c!=null) c.disconnect(); }
    }
    void firstLoad(Runnable ready) {
        main.removeCallbacks(startPage);
        initial=ready;
        if(!supported) {startPage.run();return;}
        main.postDelayed(startPage,1800);
        refresh();
    }
    void resume() {
        if(!supported || closed || watching) return;
        try { manager.registerDefaultNetworkCallback(changes,main);watching=true; }
        catch(RuntimeException ignored) {}
        refresh();
    }
    void pause() {
        if(watching) {
            try { manager.unregisterNetworkCallback(changes); } catch(RuntimeException ignored) {}
        }
        watching=false;main.removeCallbacks(retry);
    }
    private void refresh() {
        main.removeCallbacks(retry);
        if(closed || !supported) return;
        if(!onMesh()) {
            generation++;desired=false;direct=false;
            apply(); return;
        }
        if(checking) return;
        checking=true;
        int token=++generation;
        worker.execute(()->{
            boolean ready=healthy();
            main.post(()->{
                checking=false;
                if(closed) return;
                if(token!=generation) { if(watching) refresh();return; }
                desired=ready && onMesh();
                if(!desired) direct=false;
                apply();
                if(watching && !desired) main.postDelayed(retry,45000);
            });
        });
    }
    // Serialize process-wide WebView overrides. Never reload a live page or
    // repeat an in-flight upload, mix change or vote when a network changes.
    private void apply() {
        if(applying) return;
        if(installed==desired) { startPage.run();return; }
        final boolean next=desired;
        applying=true;
        Runnable finished=()->{
            applying=false;installed=next;direct=next && desired && !closed;
            apply();
        };
        try {
            ProxyController control=ProxyController.getInstance();
            if(next) {
                ProxyConfig config=new ProxyConfig.Builder()
                    .addProxyRule("http://"+node+":18443",ProxyConfig.MATCH_HTTPS)
                    .addDirect(ProxyConfig.MATCH_HTTPS)
                    .addBypassRule(HOST).setReverseBypassEnabled(true).build();
                control.setProxyOverride(config,main::post,finished);
            } else control.clearProxyOverride(main::post,finished);
        } catch(RuntimeException ignored) {
            applying=false;direct=false;desired=false;
            startPage.run();
        }
    }
    HttpsURLConnection download(URL url) throws IOException {
        if(StudioRoute.filename(url.toString())==null)
            throw new IOException();
        if(direct && onMesh() && healthy()) return (HttpsURLConnection)url.openConnection(proxy);
        return (HttpsURLConnection)url.openConnection();
    }
    void close() {
        pause();closed=true;initial=null;generation++;
        main.removeCallbacks(startPage);
        desired=false;direct=false;apply();worker.shutdownNow();
    }
}
