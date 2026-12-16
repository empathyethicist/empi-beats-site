import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.net.ssl.HttpsURLConnection;

/** Run on the authorized controller only. No accounts, media, cookies or writes. */
class CheckRoute {
    private static final String studio="https://studio.empibeats.com";
    private static byte[] get(Proxy via,String path,int code) throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)URI.create(studio+path).toURL().openConnection(via);
        c.setConnectTimeout(4000);c.setReadTimeout(7000);
        c.setUseCaches(false);c.setInstanceFollowRedirects(false);
        try {
            if(c.getResponseCode()!=code) throw new IOException(path+" returned "+c.getResponseCode());
            boolean mesh=via!=Proxy.NO_PROXY;
            if(mesh!="mesh".equals(c.getHeaderField("X-Empi-Route"))) throw new IOException("Wrong route");
            System.out.println((mesh?"mesh":"tunnel")+" "+path+" "+code);
            if(code!=200) return null;
            try(InputStream in=c.getInputStream()) {
                return MessageDigest.getInstance("SHA-256").digest(in.readNBytes(256*1024));
            }
        } finally {c.disconnect();}
    }
    public static void main(String[] args) throws Exception {
        Proxy mesh=new Proxy(Proxy.Type.HTTP,new InetSocketAddress(System.getenv("EMPI_MESH_BIND"),18443));
        get(mesh,"/.well-known/empi-mesh",204);
        get(Proxy.NO_PROXY,"/.well-known/empi-mesh",404);
        for(String path:new String[]{"/studio/","/studio/sw.js","/account/session"})
            if(!Arrays.equals(get(mesh,path,200),get(Proxy.NO_PROXY,path,200))) throw new IOException("Responses differ");
        for(String path:new String[]{"/api/asks","/api/live","/api/projects"}) get(mesh,path,401);
        get(mesh,"/account/android",403);
        get(mesh,"/founder",403);
        get(mesh,"/mcp/invalid-invitation",403);
        System.out.println("HTTPS routes, anonymous session, recovery boundary and shell parity passed");
    }
}
