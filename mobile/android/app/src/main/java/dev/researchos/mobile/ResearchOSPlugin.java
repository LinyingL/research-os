package dev.researchos.mobile;

import android.content.SharedPreferences;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/** Credentials stay in native encrypted storage, never in the WebView. */
@CapacitorPlugin(name = "ResearchOS")
public class ResearchOSPlugin extends Plugin {
    private static final String KEY = "researchos-phone-v1";
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("researchos-pairing", 0);
    }
    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY)) return ((KeyStore.SecretKeyEntry)store.getEntry(KEY, null)).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private synchronized void save(JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        if (!preferences().edit().putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("value", Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit())
            throw new Exception("Phone could not save this connection");
    }
    private synchronized JSONObject saved() throws Exception {
        String value = preferences().getString("value", null);
        if (value == null) return null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128,
            Base64.decode(preferences().getString("iv", ""), Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(value, Base64.NO_WRAP)), StandardCharsets.UTF_8));
    }
    @PluginMethod public void status(PluginCall call) {
        try {
            JSONObject value = saved();
            JSObject result = new JSObject();
            result.put("paired", value != null);
            if (value != null) { result.put("server", value.getString("server")); result.put("name", value.optString("name", "Mac")); }
            call.resolve(result);
        } catch (Exception error) { call.reject("Phone connection could not be read. Pair again.", "STORAGE"); }
    }
    @PluginMethod public void forget(PluginCall call) {
        preferences().edit().clear().apply();
        call.resolve();
    }
    @PluginMethod public void networkStatus(PluginCall call) {
        try {
            ConnectivityManager manager = getContext().getSystemService(ConnectivityManager.class);
            NetworkCapabilities caps = manager.getNetworkCapabilities(manager.getActiveNetwork());
            JSObject result = new JSObject();
            result.put("connected", caps != null);
            result.put("vpn", caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN));
            call.resolve(result);
        } catch (Exception error) { call.reject("暂时无法读取手机网络状态。", "NETWORK_STATUS"); }
    }
    @PluginMethod public void openTailscale(PluginCall call) {
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
        if (intent == null) { call.reject("请先安装并登录 Tailscale。", "TAILSCALE_MISSING"); return; }
        getActivity().runOnUiThread(() -> {
            try { getActivity().startActivity(intent); call.resolve(); }
            catch (Exception error) { call.reject("无法打开 Tailscale，请手动打开它。", "TAILSCALE_OPEN"); }
        });
    }
    @PluginMethod public void clipboardCode(PluginCall call) {
        // Called only by the person's explicit paste button. Never persist or log it.
        getActivity().runOnUiThread(() -> {
            try {
                ClipboardManager clipboard = (ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                String value = clipboard.hasPrimaryClip() ? String.valueOf(clipboard.getPrimaryClip().getItemAt(0).coerceToText(getContext())).trim() : "";
                if (!value.startsWith("researchos://pair/") || value.length() > 4096) {
                    call.reject("剪贴板里没有有效的 Research OS 连接码。", "CLIPBOARD"); return;
                }
                JSObject result = new JSObject(); result.put("code", value); call.resolve(result);
            } catch (Exception error) { call.reject("暂时无法粘贴连接码，请手动粘贴。", "CLIPBOARD"); }
        });
    }
    @PluginMethod public void minimize(PluginCall call) {
        getActivity().runOnUiThread(() -> { getActivity().moveTaskToBack(true); call.resolve(); });
    }
    private static String sha(byte[] bytes) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder result = new StringBuilder();
        for (byte value : digest) result.append(String.format(Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }
    private JSObject request(JSONObject settings, String method, String path, String body, boolean pairing) throws Exception {
        URI base = new URI(settings.getString("server"));
        if (!"https".equals(base.getScheme()) || base.getHost() == null || base.getRawUserInfo() != null
                || base.getRawQuery() != null || base.getRawFragment() != null
                || (base.getPath() != null && !base.getPath().isEmpty()))
            throw new Exception("Invalid encrypted server address");
        if (!(path.startsWith("/api/") || (pairing && path.equals("/pair"))) || path.startsWith("//")
                || path.length() > 8192 || !(method.equals("GET") || method.equals("POST")))
            throw new Exception("Invalid phone request");
        final String pin = settings.getString("fingerprint").toLowerCase(Locale.ROOT);
        if (!pin.matches("[a-f0-9]{64}")) throw new Exception("Invalid certificate fingerprint");
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[]{new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException { throw new CertificateException(); }
            public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                try {
                    if (chain.length == 0) throw new CertificateException();
                    chain[0].checkValidity();
                    if (!MessageDigest.isEqual(pin.getBytes(StandardCharsets.US_ASCII),
                            sha(chain[0].getEncoded()).getBytes(StandardCharsets.US_ASCII)))
                        throw new CertificateException("This Mac's certificate changed. Pair again on the Mac.");
                } catch (Exception error) { throw new CertificateException("Mac certificate could not be verified", error); }
            }
        }}, null);
        HttpsURLConnection connection = (HttpsURLConnection)new URI(settings.getString("server") + path).toURL().openConnection();
        connection.setSSLSocketFactory(context.getSocketFactory());
        // The exact certificate is pinned above, including for private IPs.
        // This is per-connection; the platform's global trust settings stay intact.
        connection.setHostnameVerifier((hostname, session) -> {
            try { return MessageDigest.isEqual(pin.getBytes(StandardCharsets.US_ASCII),
                sha(session.getPeerCertificates()[0].getEncoded()).getBytes(StandardCharsets.US_ASCII)); }
            catch (Exception error) { return false; }
        });
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(35000);
        connection.setRequestMethod(method);
        connection.setRequestProperty("X-ResearchOS-Lang", "zh");
        if (!pairing) connection.setRequestProperty("Authorization", "Bearer " + settings.getString("token"));
        try {
            if (method.equals("POST")) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > 262144) throw new Exception("Request too large");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (java.io.OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            }
            int status = connection.getResponseCode();
            String media = connection.getContentType();
            boolean image = media != null && media.startsWith("image/");
            if (!image && (media == null || !media.startsWith("application/json"))) throw new Exception("Unexpected server response");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (stream != null) try (InputStream input = stream) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) {
                    if (output.size() + count > 8388608) throw new Exception("Preview too large");
                    output.write(buffer, 0, count);
                }
            }
            JSObject result = new JSObject();
            result.put("status", status); result.put("contentType", media); result.put("binary", image);
            result.put("body", image ? Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
                : new String(output.toByteArray(), StandardCharsets.UTF_8));
            return result;
        } finally { connection.disconnect(); }
    }
    @PluginMethod public void pair(PluginCall call) {
        executor.execute(() -> {
            try {
                String encoded = call.getString("code", "").trim();
                if (!encoded.startsWith("researchos://pair/") || encoded.length() > 4096) throw new Exception("Paste the connection code from your Mac");
                JSONObject config = new JSONObject(new String(Base64.decode(encoded.substring(18),
                    Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING), StandardCharsets.UTF_8));
                if (config.getInt("v") != 1 || !config.getString("code").matches("[A-Za-z0-9_-]{32,128}")) throw new Exception("Unsupported connection code");
                String name = call.getString("name", Build.MANUFACTURER + " " + Build.MODEL).trim();
                if (name.length() > 80) name = name.substring(0, 80);
                JSONObject body = new JSONObject().put("code", config.getString("code")).put("name", name);
                JSObject response = request(config, "POST", "/pair", body.toString(), true);
                JSONObject answer = new JSONObject(response.getString("body"));
                if (response.getInteger("status") != 200) throw new Exception(answer.optString("message", "Pairing failed"));
                config.remove("code");
                config.put("token", answer.getString("token")).put("device_id", answer.getString("device_id")).put("name", answer.optString("name", "Mac"));
                save(config);
                JSObject result = new JSObject(); result.put("paired", true); result.put("name", config.getString("name")); result.put("server", config.getString("server"));
                call.resolve(result);
            } catch (Exception error) {
                String message = error.getMessage() == null ? "配对没有完成，请重试。" : error.getMessage();
                if (error instanceof java.net.SocketTimeoutException || error instanceof java.net.ConnectException)
                    message = "连接 Mac 超时。请检查两端 Tailscale 已连接、Research OS 未被排除，以及 Mac 已开机并运行配套版本。";
                else if (error instanceof javax.net.ssl.SSLException)
                    message = "无法核对 Mac 的证书，请从 Mac 重新生成连接码。";
                call.reject(message, "PAIR", error);
            }
        });
    }
    @PluginMethod public void api(PluginCall call) {
        executor.execute(() -> {
            try {
                JSONObject settings = saved();
                if (settings == null) { call.reject("Pair this phone with your Mac first", "UNPAIRED"); return; }
                call.resolve(request(settings, call.getString("method", "GET"), call.getString("path", ""), call.getString("body", "{}"), false));
            } catch (Exception error) { call.reject("无法连接 Mac。请检查 Mac 已开机、Research OS 正在运行，以及两端网络可达。", "NETWORK", error); }
        });
    }
    @Override protected void handleOnDestroy() { executor.shutdownNow(); super.handleOnDestroy(); }
}
