package com.ourpot.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Copies a file of the app to a place the user picks on Android's own "save" screen. That needs no
 * storage permission on any Android version.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    /**
     * Options: `path`, the file:// address of the file, and `name`, the name to suggest. Pass the
     * address and not the content: Android keeps the options while its screen is open, and closes
     * the app when they are too big.
     * Result: `name`, the name the file was saved under. Empty when the user closed the screen.
     */
    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        try {
            startActivityForResult(call, intent, "copyToChosenPlace");
        } catch (ActivityNotFoundException e) {
            call.reject("This phone has no screen to save a file", e);
        }
    }

    @ActivityCallback
    private void copyToChosenPlace(PluginCall call, ActivityResult result) {
        Intent chosen = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || chosen == null || chosen.getData() == null) {
            call.resolve();
            return;
        }
        execute(() -> copy(call, chosen.getData()));
    }

    private void copy(PluginCall call, Uri target) {
        ContentResolver resolver = getContext().getContentResolver();
        File source = new File(Uri.parse(call.getString("path")).getPath());
        // "wt" empties a file that is replaced. With "w" the end of a longer old file can stay.
        try (InputStream in = new FileInputStream(source); OutputStream out = resolver.openOutputStream(target, "wt")) {
            byte[] buffer = new byte[64 * 1024];
            for (int length = in.read(buffer); length >= 0; length = in.read(buffer)) {
                out.write(buffer, 0, length);
            }
        } catch (IOException | RuntimeException e) {
            call.reject("The file was not saved: " + e.getMessage(), e);
            return;
        }
        call.resolve(new JSObject().put("name", nameOf(resolver, target, call.getString("name"))));
    }

    /** The user can change the name on the save screen. */
    private String nameOf(ContentResolver resolver, Uri file, String suggested) {
        try (Cursor cursor = resolver.query(file, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (RuntimeException e) {
            // The file is saved, only its name cannot be read.
        }
        return suggested;
    }
}
