package io.github.kwy404.hivedesk;

import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HiveNativePlugin.class);
        super.onCreate(savedInstanceState);
        followFontSize();
    }

    @Override
    public void onResume() {
        super.onResume();
        followFontSize();
    }

    /** Text follows the font size the person picked in the system settings (the web view ignores it by default). */
    private void followFontSize() {
        try {
            float scale = getResources().getConfiguration().fontScale;
            int zoom = Math.round(Math.max(0.85f, Math.min(2.0f, scale)) * 100);
            WebSettings ws = getBridge().getWebView().getSettings();
            if (ws.getTextZoom() != zoom) ws.setTextZoom(zoom);
        } catch (Exception ignored) {
            // the web view is not ready yet; the next resume sets it
        }
    }
}
