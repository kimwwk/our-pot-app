package com.ourpot.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebSettings;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private boolean keyboardOpen = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SaveFilePlugin.class);
        super.onCreate(savedInstanceState);
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), this::endAboveKeyboard);
        letAmountsShrink();
    }

    /**
     * The WebView makes text smaller than 8 px that size, and then enlarges it by the phone's font size
     * setting. With a large font, an amount that shrinks to fit its box (FitText.tsx) could then not get
     * small enough. Lower the limit by as much, so that on the screen it stays about 8 px.
     */
    private void letAmountsShrink() {
        if (getBridge() == null) return; // no usable WebView: Capacitor shows a message about it
        WebSettings settings = getBridge().getWebView().getSettings();
        int textZoom = settings.getTextZoom(); // 130 when the phone's font is 1.3 times the default
        if (textZoom > 100) settings.setMinimumFontSize(8 * 100 / textZoom);
    }

    /**
     * Make the page end where the keyboard starts. Android does not do this for an app that draws
     * behind the status bar, as this one does, and the keyboard would cover the text box in use.
     * The page gets `data-keyboard` on its html element, so that the bottom bar can stay out of the way.
     */
    private WindowInsetsCompat endAboveKeyboard(View content, WindowInsetsCompat insets) {
        int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
        // With a physical keyboard there is only an empty strip behind the phone's navigation bar.
        if (keyboard <= insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom) keyboard = 0;
        content.setPadding(0, 0, 0, keyboard);
        if (keyboardOpen != keyboard > 0) {
            keyboardOpen = keyboard > 0;
            if (keyboardOpen) matchPageBackground(content);
            getBridge().getWebView().evaluateJavascript("document.documentElement.toggleAttribute('data-keyboard', " + keyboardOpen + ")", null);
        }
        if (keyboard == 0) return insets;
        // Or a newer WebView makes room for the keyboard a second time.
        return new WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build();
    }

    /**
     * While the keyboard slides in or out, there is a moment with nothing of the page above it. Show the
     * page's own background there: `--background` in globals.css. The app's theme can differ from the phone's,
     * so read it from the status bar's icons, which ThemeProvider.tsx sets to match: dark ones on a light page.
     */
    private void matchPageBackground(View content) {
        boolean light = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).isAppearanceLightStatusBars();
        int background = Color.parseColor(light ? "#f6f8f6" : "#0c1610");
        content.setBackgroundColor(background);
        getBridge().getWebView().setBackgroundColor(background);
    }
}
