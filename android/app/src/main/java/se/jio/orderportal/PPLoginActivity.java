package se.jio.orderportal;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * Inloggning mot nya Projektportalen.
 *
 * Öppnar den riktiga webbappen (new-app.projektportalen.se) i en egen WebView, där
 * användaren loggar in som vanligt (Microsoft Entra eller BankID). När webbappen har
 * aktiverat en session sparar den {csrfToken, expiresAt, loginUser} i
 * sessionStorage['pp_session_rotation']. Då lämnar vi tillbaka den till appen och stänger.
 *
 * Sessionscookien för new-api.projektportalen.se ligger kvar i WebViewens CookieManager,
 * som appens egna HTTP-anrop (CapacitorHttp) delar. Appen ser aldrig lösenordet.
 */
public class PPLoginActivity extends AppCompatActivity {

    public static final String EXTRA_ROTATION = "rotation";
    private static final String START_URL = "https://new-app.projektportalen.se/";
    private static final String APP_HOST = "new-app.projektportalen.se";
    private static final String READ_ROTATION_JS =
        "(function(){try{return sessionStorage.getItem('pp_session_rotation')||'';}catch(e){return '';}})()";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private boolean done = false;

    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            checkForSession();
            if (!done) handler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#1F2937"));
        int pad = (int) (8 * getResources().getDisplayMetrics().density);
        bar.setPadding(pad * 2, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Logga in i Projektportalen");
        title.setTextColor(Color.WHITE);
        title.setTextSize(16);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button cancel = new Button(this);
        cancel.setText("Avbryt");
        cancel.setOnClickListener(v -> cancel());
        bar.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                checkForSession();
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);
        web.loadUrl(START_URL);
        handler.postDelayed(poll, 1500);
    }

    private void checkForSession() {
        if (done || web == null) return;
        String url = web.getUrl();
        if (url == null) return;
        Uri uri = Uri.parse(url);
        if (!APP_HOST.equalsIgnoreCase(uri.getHost())) return;
        web.evaluateJavascript(READ_ROTATION_JS, value -> {
            if (done || value == null) return;
            try {
                Object parsed = new JSONTokener(value).nextValue();
                if (!(parsed instanceof String)) return;
                String raw = (String) parsed;
                if (raw.isEmpty()) return;
                JSONObject o = new JSONObject(raw);
                if (!o.has("csrfToken") || !o.has("loginUser")) return;
                done = true;
                handler.removeCallbacks(poll);
                CookieManager.getInstance().flush();
                Intent data = new Intent();
                data.putExtra(EXTRA_ROTATION, raw);
                setResult(RESULT_OK, data);
                finish();
            } catch (Exception ignored) {
                // Inte inloggad än – försök igen vid nästa kontroll.
            }
        });
    }

    private void cancel() {
        done = true;
        handler.removeCallbacks(poll);
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else cancel();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(poll);
        if (web != null) {
            web.stopLoading();
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
