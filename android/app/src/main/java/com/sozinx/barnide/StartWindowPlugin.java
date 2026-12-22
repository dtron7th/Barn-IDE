package com.sozinx.barnide;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/* The start window (www/js/splash.js) floats over the home screen, so Barn IDE starts see-through.
   The page calls ready() when its start window is up, and done() when the editor opens. */
@CapacitorPlugin(name = "StartWindow")
public class StartWindowPlugin extends Plugin {

    @PluginMethod
    public void ready(PluginCall call) {
        MainActivity a = (MainActivity) getActivity();
        a.runOnUiThread(a::startWindowReady);
        call.resolve();
    }

    @PluginMethod
    public void done(PluginCall call) {
        MainActivity a = (MainActivity) getActivity();
        a.runOnUiThread(a::startWindowDone);
        call.resolve();
    }
}
