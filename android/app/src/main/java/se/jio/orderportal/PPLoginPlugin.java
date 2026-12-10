package se.jio.orderportal;

import android.app.Activity;
import android.content.Intent;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Capacitor-plugin: öppnar Projektportalens inloggning och rensar sessionen vid utloggning. */
@CapacitorPlugin(name = "PPLogin")
public class PPLoginPlugin extends Plugin {

    @PluginMethod
    public void login(PluginCall call) {
        Intent intent = new Intent(getContext(), PPLoginActivity.class);
        startActivityForResult(call, intent, "onLoginResult");
    }

    @ActivityCallback
    private void onLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            JSObject ret = new JSObject();
            ret.put("rotation", data.getStringExtra(PPLoginActivity.EXTRA_ROTATION));
            call.resolve(ret);
        } else {
            call.reject("Inloggningen avbröts", "CANCELLED");
        }
    }

    /** Tar bort cookies och webblagring (även inloggningssidans sparade Microsoft-konto). */
    @PluginMethod
    public void clearSession(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            CookieManager cookies = CookieManager.getInstance();
            cookies.removeAllCookies(removed -> {
                cookies.flush();
                WebStorage.getInstance().deleteAllData();
                call.resolve();
            });
        });
    }
}
