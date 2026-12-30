package com.ourpot.app;

import android.app.Activity;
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
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Copies a file of the app to a place the user picks on Android's own "save" screen. That needs no
 * storage permission on any Android version.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    /**
     * Copies one file at a time. Not with execute(): that is the one thread on which every plugin
     * works, the database too, and a slow cloud app would hold up the whole app. Static, because
     * Android can close the app's screen during a copy and open a new one, with a new plugin.
     */
    private static final ExecutorService COPIER = Executors.newSingleThreadExecutor();

    /**
     * Options: `path`, the file:// address of the file, and `name`, the name to suggest. Pass the
     * address and not the content: Android keeps the options while its screen is open, and closes
     * the app when they are too big.
     * Result: empty when the user closed the screen. Otherwise `name`, the name the file was saved
     * under, and `checked`, whether the app read the file back and it was the same.
     * Error codes: NO_APP, the phone has no save screen. NOT_OPENED, the chosen file was not
     * touched. NOT_COMPLETE, the chosen file (`data.name`) does not hold everything.
     * If Android closed the app behind its screen, the answer comes as `appRestoredResult`.
     */
    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        // Ask first. Without such an app, Android answers the launch with an error and also with
        // "cancelled", and the page would show whichever comes first.
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            call.reject("This phone has no app to save files with", "NO_APP");
            return;
        }
        startActivityForResult(call, intent, "copyToChosenPlace");
    }

    @ActivityCallback
    private void copyToChosenPlace(PluginCall call, ActivityResult result) {
        Intent chosen = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || chosen == null || chosen.getData() == null) {
            call.resolve();
            return;
        }
        COPIER.execute(() -> {
            Runnable answer = copy(call, chosen.getData());
            execute(answer); // only the copy is slow, and Capacitor's lists of calls are not made for two threads
        });
    }

    /**
     * Answers when no file is being copied. A copy goes on without the page that asked for it, for
     * example after Android closed the app behind the save screen. That answer comes first.
     */
    @PluginMethod
    public void waitForCopy(PluginCall call) {
        COPIER.execute(() -> execute(() -> call.resolve()));
    }

    /** Returns what gives the page its answer. */
    private Runnable copy(PluginCall call, Uri target) {
        ContentResolver resolver = getContext().getContentResolver();
        File source = new File(Uri.parse(call.getString("path")).getPath());
        boolean opened = false;
        // "wt" empties a file that is replaced. With "w" the end of a longer old file can stay.
        try (InputStream in = new FileInputStream(source); OutputStream out = resolver.openOutputStream(target, "wt")) {
            if (out == null) throw new IOException("The place gave no file to write to");
            opened = true;
            byte[] buffer = new byte[64 * 1024];
            for (int length = in.read(buffer); length >= 0; length = in.read(buffer)) {
                out.write(buffer, 0, length);
            }
        } catch (IOException | RuntimeException e) {
            if (opened) return notComplete(call, target, e);
            return () -> call.reject("The chosen file could not be opened: " + e.getMessage(), "NOT_OPENED", e);
        }

        Boolean same = holdsTheSame(source, target);
        // Another app, such as Google Drive, may still be working on the file: then this is not known.
        boolean onThisPhone = String.valueOf(target.getAuthority()).startsWith("com.android.");
        if (Boolean.FALSE.equals(same) && onThisPhone) {
            return notComplete(call, target, new IOException("The file is not the same when it is read back"));
        }
        JSObject file = new JSObject().put("name", nameOf(call, target)).put("checked", Boolean.TRUE.equals(same));
        return () -> call.resolve(file);
    }

    private Runnable notComplete(PluginCall call, Uri target, Exception reason) {
        JSObject file = new JSObject().put("name", nameOf(call, target));
        return () -> call.reject("The file is not complete: " + reason.getMessage(), "NOT_COMPLETE", reason, file);
    }

    /** Read both files and compare them. Null when the place does not let the app read the file. */
    private Boolean holdsTheSame(File source, Uri target) {
        ExecutorService reader = Executors.newSingleThreadExecutor();
        try {
            return reader.submit(() -> {
                try (
                    InputStream expected = new BufferedInputStream(new FileInputStream(source));
                    InputStream actual = new BufferedInputStream(getContext().getContentResolver().openInputStream(target))
                ) {
                    int value;
                    do {
                        value = expected.read();
                        if (value != actual.read()) return false;
                    } while (value >= 0);
                    return true;
                }
            }).get(30, TimeUnit.SECONDS); // a cloud app may want to download the file first
        } catch (ExecutionException | TimeoutException | InterruptedException e) {
            return null;
        } finally {
            reader.shutdownNow();
        }
    }

    /** The user can change the name on the save screen. */
    private String nameOf(PluginCall call, Uri file) {
        String[] name = { OpenableColumns.DISPLAY_NAME };
        try (Cursor cursor = getContext().getContentResolver().query(file, name, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (RuntimeException e) {
            // Only the name cannot be read.
        }
        return call.getString("name");
    }
}
