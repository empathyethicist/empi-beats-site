package com.empibeats.studio.preview;

import android.app.AlertDialog;
import android.content.*;
import android.graphics.Bitmap;
import android.net.Uri;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebMessageCompat;
import java.util.Collections;

final class StudioWindow extends FrameLayout {
    private final StudioActivity host;
    private final StudioFiles files;
    private final StudioMesh mesh;
    private final LinearLayout fallback;
    private final TextView detail;
    private final ProgressBar loading;
    private WebView web;
    private String requested=StudioRoute.HOME;
    private boolean failed;

    StudioWindow(StudioActivity activity) {
        super(activity);
        host=activity;
        mesh=new StudioMesh(host);
        files=new StudioFiles(host,mesh);
        setBackgroundColor(0xff0a0f1a);
        loading=new ProgressBar(host,null,android.R.attr.progressBarStyleHorizontal);
        addView(loading,new FrameLayout.LayoutParams(-1,host.dp(4),Gravity.TOP));
        fallback=new LinearLayout(host);
        fallback.setOrientation(LinearLayout.VERTICAL);
        fallback.setGravity(Gravity.CENTER);
        fallback.setBackgroundColor(0xff0a0f1a);
        int space=host.dp(24);
        fallback.setPadding(space,space,space,space);
        TextView title=new TextView(host);
        title.setText("EMPI’s Studio");title.setTextSize(25);title.setTextColor(0xffeabc78);
        fallback.addView(title);
        detail=new TextView(host);detail.setTextColor(0xffe0e8ef);detail.setTextSize(17);
        detail.setGravity(Gravity.CENTER);detail.setPadding(0,space,0,space);
        fallback.addView(detail);
        Button retry=new Button(host);retry.setText("Retry Studio");retry.setAllCaps(false);
        retry.setOnClickListener(v->load(requested));
        fallback.addView(retry,new LinearLayout.LayoutParams(-1,-2));
        Button play=new Button(host);play.setText("Play offline pads");play.setAllCaps(false);
        play.setOnClickListener(v->host.openPads(120));
        fallback.addView(play,new LinearLayout.LayoutParams(-1,-2));
        fallback.setVisibility(GONE);
        addView(fallback,new FrameLayout.LayoutParams(-1,-1));
    }
    private void error(String text) {
        failed=true;
        loading.setVisibility(GONE); detail.setText(text); fallback.setVisibility(VISIBLE);
        if(web!=null) web.setVisibility(INVISIBLE);
    }
    private void notice(String text) { Toast.makeText(host,text,Toast.LENGTH_LONG).show(); }
    private void create() {
        WebView view=new WebView(host);
        web=view;
        view.setBackgroundColor(0xff0a0f1a);
        view.setSaveEnabled(false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings s=view.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setUserAgentString(s.getUserAgentString()+" EMPIStudio/0.3");
        CookieManager.getInstance().setAcceptThirdPartyCookies(view,false);
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            try { WebSettingsCompat.setWebAuthenticationSupport(s,WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP); }
            catch(UnsupportedOperationException e) { notice("Update Android System WebView for in-app passkeys."); }
        }
        // Isolated, main-frame messages. No general JavaScript interface, file API or authentication bridge.
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view,"empiApp",Collections.singleton(StudioRoute.ORIGIN),
                (sender,message,origin,main,reply)->{
                    if(sender!=web || !main || !("https".equals(origin.getScheme()) &&
                       "studio.empibeats.com".equals(origin.getEncodedAuthority())) ||
                       !StudioRoute.entry(sender.getUrl()) || message.getType()!=WebMessageCompat.TYPE_STRING) return;
                    String value=message.getData();
                    if(value==null || value.length()>4096) return;
                    int bpm=StudioRoute.tempo(value);
                    if(bpm>0) host.openPads(bpm);
                    else if(value.startsWith("save:")) files.request(value.substring(5));
                    else if(value.startsWith("share:")) share(value.substring(6));
                });
        }
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView sender,WebResourceRequest request) {
                if(!request.isForMainFrame()) return true;
                String url=request.getUrl().toString();
                if(StudioRoute.inside(url)) return false;
                if(StudioRoute.entry(sender.getUrl()) && StudioRoute.filename(url)!=null) files.request(url);
                else if(url.equals(StudioRoute.ORIGIN+"/founder")) recovery();
                else notice("This link is outside EMPI’s Studio.");
                return true;
            }
            @Override public void onPageStarted(WebView sender,String url,Bitmap icon) {
                if(!StudioRoute.inside(url)) { sender.stopLoading(); return; }
                if(StudioRoute.entry(url)) requested=url;
                files.cancelUpload();
                loading.setVisibility(VISIBLE);
            }
            @Override public void onPageFinished(WebView sender,String url) {
                if(sender!=web || failed) return;
                loading.setVisibility(GONE);
                CookieManager.getInstance().flush();
            }
            @Override public void onReceivedError(WebView sender,WebResourceRequest request,WebResourceError e) {
                if(request.isForMainFrame() && sender==web) error("Studio couldn’t connect. Your beat machine is available offline.");
            }
            @Override public void onReceivedHttpError(WebView sender,WebResourceRequest request,WebResourceResponse r) {
                if(request.isForMainFrame() && sender==web) error("Studio is unavailable. Try again or play the offline kit.");
            }
            @Override public boolean onRenderProcessGone(WebView sender,RenderProcessGoneDetail details) {
                removeView(sender);sender.destroy();
                if(sender==web) { web=null;error("Studio paused. Reopen it when you’re ready."); }
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView sender,int value) {
                loading.setProgress(value);
                if(value==100) loading.setVisibility(GONE);
            }
            @Override public boolean onShowFileChooser(WebView sender,ValueCallback<Uri[]> cb,FileChooserParams params) {
                if(sender!=web || !StudioRoute.entry(sender.getUrl()) || params.getMode()!=FileChooserParams.MODE_OPEN) {
                    cb.onReceiveValue(null);return true;
                }
                return files.choose(cb);
            }
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        });
        view.setDownloadListener((url,agent,disposition,mime,length)->{
            if(StudioRoute.entry(view.getUrl()) && StudioRoute.filename(url)!=null) files.request(url);
            else notice("Choose a Studio export to save.");
        });
        addView(view,0,new FrameLayout.LayoutParams(-1,-1));
    }
    private void recovery() {
        new AlertDialog.Builder(host).setTitle("Founder recovery")
            .setMessage("Continue to the separate recovery sign-in in your browser?")
            .setNegativeButton("Cancel",null).setPositiveButton("Continue",(dialog,i)->{
                try { host.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(StudioRoute.ORIGIN+"/founder"))); }
                catch(ActivityNotFoundException e) { notice("No browser available."); }
            }).show();
    }
    private void share(String link) {
        if(!link.matches("https://studio\\.empibeats\\.com/(studio/#invite=|mcp/)[a-zA-Z0-9_-]{16,64}")) return;
        Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,link);
        host.startActivity(Intent.createChooser(share,"Share EMPI invitation"));
    }
    void load(String url) {
        if(!StudioRoute.entry(url)) url=StudioRoute.HOME;
        requested=url; failed=false; fallback.setVisibility(GONE);
        if(web==null) {
            try { create(); }
            catch(RuntimeException e) {
                if(web!=null) {removeView(web);web.destroy();web=null;}
                error("Update Android System WebView to open Studio.");return;
            }
        }
        web.setVisibility(VISIBLE);
        final WebView target=web;
        mesh.firstLoad(()->{ if(web==target) target.loadUrl(requested); });
    }
    boolean handle(int code,int result,Intent data) { return files.handle(code,result,data); }
    void back() {
        if(failed || web==null) { host.moveTaskToBack(true);return; }
        WebView current=web;
        current.evaluateJavascript("(()=>{const ds=[...document.querySelectorAll('dialog[open]')];"+
            "if(!ds.length)return false;const d=document.activeElement?.closest('dialog[open]')||ds.at(-1);"+
            "if(d.requestClose)d.requestClose();else d.close();return true})()",closed->{
            if(current!=web || "true".equals(closed)) return;
            if(current.canGoBack()) current.goBack();
            else if(!StudioRoute.entry(current.getUrl())) load(StudioRoute.HOME);
            else host.moveTaskToBack(true);
        });
    }
    void pause() { mesh.pause(); if(web!=null) web.onPause(); }
    void resume() { mesh.resume(); if(web!=null) web.onResume(); }
    void destroy() {
        files.destroy(); mesh.close();
        if(web!=null) { removeView(web);web.destroy();web=null; }
    }
}
