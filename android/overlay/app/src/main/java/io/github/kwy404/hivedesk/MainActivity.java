package io.github.kwy404.hivedesk;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HiveNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
