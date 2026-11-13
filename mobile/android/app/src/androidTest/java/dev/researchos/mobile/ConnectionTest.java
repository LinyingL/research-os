package dev.researchos.mobile;

import static org.junit.Assert.*;

import android.graphics.Bitmap;
import android.os.Bundle;
import android.util.Base64;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Run only against mobile/tests/fixture.py, never a real project or model. */
@RunWith(AndroidJUnit4.class)
public class ConnectionTest {
    private ActivityScenario<MainActivity> scenario;

    private ResearchOSPlugin plugin() {
        AtomicReference<ResearchOSPlugin> result = new AtomicReference<>();
        scenario.onActivity(activity -> result.set((ResearchOSPlugin)
            activity.getBridge().getPlugin("ResearchOS").getInstance()));
        return result.get();
    }

    private JSObject nativeCall(String method, JSObject data) throws Exception {
        CompletableFuture<JSObject> answer = new CompletableFuture<>();
        PluginCall call = new PluginCall(null, "ResearchOS", "test", method, data) {
            @Override public void resolve(JSObject value) { answer.complete(value); }
            @Override public void resolve() { answer.complete(new JSObject()); }
            @Override public void reject(String message, String code, Exception error, JSObject extra) {
                answer.completeExceptionally(new Exception(code + ": " + message));
            }
        };
        ResearchOSPlugin nativePlugin = plugin();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            switch (method) {
                case "pair": nativePlugin.pair(call); break;
                case "forget": nativePlugin.forget(call); break;
                case "status": nativePlugin.status(call); break;
                case "api": nativePlugin.api(call); break;
                case "networkStatus": nativePlugin.networkStatus(call); break;
                default: throw new AssertionError(method);
            }
        });
        return answer.get(45, TimeUnit.SECONDS);
    }

    private String js(String expression) throws Exception {
        CompletableFuture<String> answer = new CompletableFuture<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView()
            .evaluateJavascript(expression, answer::complete));
        return answer.get(10, TimeUnit.SECONDS);
    }

    private void waitFor(String expression) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(40);
        while (System.nanoTime() < deadline) {
            if ("true".equals(js("Boolean(" + expression + ")"))) return;
            Thread.sleep(150);
        }
        fail("Phone view did not reach the expected state: " + expression);
    }

    private String button(String text) {
        return "[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.textContent==="
            + JSONObject.quote(text) + ")";
    }

    private void click(String text) throws Exception {
        waitFor(button(text));
        js(button(text) + ".click()");
    }

    private void fill(String label, String text) throws Exception {
        String field = "document.getElementById([...document.querySelectorAll('label')]"
            + ".find(l=>l.textContent===" + JSONObject.quote(label) + ").htmlFor)";
        waitFor("[...document.querySelectorAll('label')].some(l=>l.textContent==="
            + JSONObject.quote(label) + ")");
        js("(()=>{const e=" + field + ";e.value=" + JSONObject.quote(text)
            + ";e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    }

    private void refreshUntil(String expression) throws Exception {
        for (int index = 0; index < 40; index++) {
            waitFor(button("刷新"));
            if ("true".equals(js("Boolean(" + expression + ")"))) return;
            click("刷新");
            Thread.sleep(300);
        }
        screenshot("native-failure");
        fail("Agent view did not reach the expected state: " + js("document.body.innerText"));
    }

    private void screenshot(String name) throws Exception {
        File directory = new File(InstrumentationRegistry.getInstrumentation()
            .getTargetContext().getFilesDir(), "native-qa");
        assertTrue(directory.isDirectory() || directory.mkdirs());
        File target = new File(directory, name + ".png");
        Bitmap image = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        try (FileOutputStream output = new FileOutputStream(target)) {
            assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, output));
        } finally { image.recycle(); }
    }

    @Test public void pinnedPairingEncryptedStorageAndTaskRoundTrip() throws Exception {
        Bundle arguments = InstrumentationRegistry.getArguments();
        String code = arguments.getString("connectionCode", "");
        Assume.assumeTrue("Supply a connectionCode from the fictional mobile test fixture", !code.isEmpty());
        JSONObject config = new JSONObject(new String(Base64.decode(code.substring(18),
            Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING), StandardCharsets.UTF_8));
        assertTrue("Only the emulator's fictional local gateway is allowed",
            config.getString("server").startsWith("https://10.0.2.2:"));
        scenario = ActivityScenario.launch(MainActivity.class);
        try {
            nativeCall("forget", new JSObject());
            config.put("fingerprint", "0".repeat(64));
            String wrongCode = "researchos://pair/" + Base64.encodeToString(config.toString()
                .getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            try {
                nativeCall("pair", new JSObject().put("code", wrongCode).put("name", "Android native test"));
                fail("A different certificate fingerprint was accepted");
            } catch (ExecutionException expected) {
                assertTrue(expected.getCause().getMessage().startsWith("PAIR:"));
            }
            assertFalse(nativeCall("status", new JSObject()).getBoolean("paired"));
            JSObject paired = nativeCall("pair", new JSObject().put("code", code).put("name", "Android native test"));
            assertTrue(paired.getBoolean("paired"));
            assertFalse("The device token must not reach JavaScript", paired.has("token"));
            String encrypted = InstrumentationRegistry.getInstrumentation().getTargetContext()
                .getSharedPreferences("researchos-pairing", 0).getString("value", "");
            assertTrue(encrypted.length() > 100);
            assertFalse(encrypted.contains("token"));

            scenario.recreate();
            assertTrue(nativeCall("status", new JSObject()).getBoolean("paired"));
            JSObject response = nativeCall("api", new JSObject().put("method", "GET").put("path", "/api/projects"));
            assertEquals(200, response.getInt("status"));
            assertTrue(response.getString("body").contains("Garden pilot"));
            assertTrue(nativeCall("networkStatus", new JSObject()).has("vpn"));
            waitFor("document.querySelector('h1')?.textContent==='现在在做什么'");
            screenshot("native-01-home");
            click("尝试");
            click("#1 比较晨光与遮阴");
            click("添加任务");
            fill("任务", "Native Android task round trip");
            waitFor(button("保存并运行"));
            fill("研究背景（可选）", "research/results/" + "a".repeat(32) + ".md");
            fill("模型版本", "gpt-6-sol");
            waitFor("[...document.querySelectorAll('select option')].some(o=>o.value==='high')");
            fill("推理强度", "high");
            screenshot("native-02-new-task");
            click("保存并运行");
            waitFor("document.querySelector('h1')?.textContent==='运行详情'");
            refreshUntil("document.body.textContent.includes('Which tray should I compare first?')");
            fill("回答", "Compare the morning tray first.");
            screenshot("native-03-agent-question");
            click("发送并继续");
            refreshUntil(button("查看交回"));
            click("查看交回");
            waitFor("document.body.textContent.includes('关键数字')");
            screenshot("native-04-result");
            click("figures/pilot.svg");
            waitFor("document.querySelector('img.file-image')?.naturalWidth>0");
            screenshot("native-05-figure");
        } finally { scenario.close(); }
    }
}
