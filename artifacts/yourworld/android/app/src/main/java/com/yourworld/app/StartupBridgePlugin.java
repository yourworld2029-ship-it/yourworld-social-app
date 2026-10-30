package com.yourworld.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Startup-only handshake. Does not change chat protection or any screen UI. */
@CapacitorPlugin(name = "StartupBridge")
public class StartupBridgePlugin extends Plugin {
    @PluginMethod
    public void contentReady(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (!(getActivity() instanceof MainActivity)) {
                call.reject("Startup activity is unavailable.");
                return;
            }
            ((MainActivity) getActivity()).acknowledgeFirstWebFrame();
            call.resolve();
        });
    }
}
