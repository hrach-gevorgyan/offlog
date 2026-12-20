package com.offlog.app;

import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

// OffologWidgetProvider opens this activity with a
// com.offlog.app://{quickadd,agenda,focus,dashboard} VIEW intent.
//
// Dispatch no intent from here. BridgeActivity already forwards
// onCreate()/onNewIntent()'s intent to every plugin, which is what
// App.svelte's getLaunchUrl()/'appUrlOpen' listener reads. Forwarding it
// by hand instead — a custom triggerJSEvent() in onCreate() — fires
// before the WebView has a listener attached and loses the event on every
// cold start. Shared text (ACTION_SEND) takes the same road: it is
// only rewritten as a com.offlog.app://share VIEW intent on its way in.
//
// Widget taps faster than about once a second appear to show a stale
// screen. The intent is delivered and the JS flags flip correctly; it
// only needs a beat to settle. Don't add a reflow, WebView.invalidate()
// or visibility-toggle workaround for it.
public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Must be called before super.onCreate() — this is what actually
        // activates the androidx.core.splashscreen compat theme attributes
        // (windowSplashScreenBackground/AnimatedIcon in styles.xml) on API
        // levels below 31, and lets the splash stay on-screen until the
        // WebView content is ready instead of dismissing as soon as the
        // Activity window is created.
        SplashScreen.installSplashScreen(this);
        registerPlugin(TodayWidgetPlugin.class);
        registerPlugin(CameraPermissionPlugin.class);
        registerPlugin(LocalNetworkPlugin.class);
        registerPlugin(FocusCardPlugin.class);
        registerPlugin(HapticsPlugin.class);
        registerPlugin(RegionPlugin.class);
        // Android closed the app in the background and is bringing it back, with
        // its first intent again: that share or widget tap is done with, and
        // the page puts back what was open (phone/reopen.ts).
        setIntent(savedInstanceState != null
            ? new Intent(Intent.ACTION_VIEW, Uri.parse("com.offlog.app://restore"), this, MainActivity.class)
            : asLink(getIntent()));
        super.onCreate(savedInstanceState);
        // capacitor.config.ts knows one color; the splash has one per theme.
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().setBackgroundColor(getColor(R.color.splashBg));
        fontScale = getResources().getConfiguration().fontScale;
    }

    // Capacitor also calls this from onCreate(), with getIntent().
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(asLink(intent));
    }

    private static final int SHARE_MAX_CHARS = 20000;

    // A share or widget tap reopened from Recents just opens the app, and so
    // does a share with no text.
    private Intent asLink(Intent intent) {
        if (intent == null) return null;
        boolean share = Intent.ACTION_SEND.equals(intent.getAction());
        if (!share && !Intent.ACTION_VIEW.equals(intent.getAction())) return intent;
        Intent plain = new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN);
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return plain;
        if (!share) return intent;
        String text, subject;
        try {
            text = extra(intent, Intent.EXTRA_TEXT);
            subject = extra(intent, Intent.EXTRA_SUBJECT);
            if (subject.isEmpty()) subject = extra(intent, Intent.EXTRA_TITLE);
        } catch (RuntimeException e) { // another app's extras may not unpack
            return plain;
        }
        if (text.isEmpty() && subject.isEmpty()) return plain;
        Uri link = new Uri.Builder().scheme("com.offlog.app").authority("share")
            .appendQueryParameter("n", Long.toString(System.currentTimeMillis()))
            .appendQueryParameter("subject", subject)
            .appendQueryParameter("text", text)
            .build();
        return new Intent(Intent.ACTION_VIEW, link, this, MainActivity.class);
    }

    private static String extra(Intent intent, String name) {
        CharSequence v = intent.getCharSequenceExtra(name);
        if (v == null) return "";
        String s = v.toString().trim();
        return s.length() > SHARE_MAX_CHARS ? s.substring(0, SHARE_MAX_CHARS) : s;
    }

    private float fontScale = 1f;

    // fontScale is in the manifest's configChanges, so a system font-size
    // change no longer recreates the activity (which reloaded the page and
    // lost the open screen). The page takes the new size here instead, scaled
    // from whatever text zoom the WebView had.
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (newConfig.fontScale == fontScale || bridge == null || bridge.getWebView() == null) return;
        WebSettings s = bridge.getWebView().getSettings();
        s.setTextZoom(Math.round(s.getTextZoom() * newConfig.fontScale / fontScale));
        fontScale = newConfig.fontScale;
    }
}
