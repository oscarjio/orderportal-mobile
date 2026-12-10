package se.jio.orderportal;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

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

    /** Sparar en PDF (base64) i appens cache och öppnar den i telefonens PDF-visare. */
    @PluginMethod
    public void openPdf(PluginCall call) {
        String b64 = call.getString("base64");
        String name = call.getString("fileName", "faktura.pdf");
        if (b64 == null || b64.isEmpty()) { call.reject("Ingen PDF"); return; }
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            File dir = new File(getContext().getCacheDir(), "fakturor");
            if (!dir.exists() && !dir.mkdirs()) { call.reject("Kunde inte skapa mapp"); return; }
            File file = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, "application/pdf");
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(view, "Öppna faktura").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Ingen app för PDF hittades på telefonen");
        } catch (Exception e) {
            call.reject("Kunde inte öppna PDF: " + e.getMessage());
        }
    }

    /** Öppnar en https-länk i telefonens webbläsare. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Ogiltig länk"); return; }
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Ingen webbläsare hittades");
        }
    }
}
