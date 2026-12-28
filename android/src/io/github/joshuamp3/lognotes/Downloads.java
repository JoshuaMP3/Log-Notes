package io.github.joshuamp3.lognotes;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.provider.MediaStore;

import java.io.IOException;
import java.io.OutputStream;

/** Puts a file in the phone's Downloads folder. */
final class Downloads {
    private Downloads() {}

    /** Returns where the file is, or null if it couldn't be saved. */
    static Uri save(ContentResolver files, String name, String type, byte[] data) {
        ContentValues about = new ContentValues();
        about.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        about.put(MediaStore.MediaColumns.MIME_TYPE, type);
        Uri file = null;
        try {
            file = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
            if (file == null) return null;
            try (OutputStream out = files.openOutputStream(file)) {
                out.write(data);
            }
            return file;
        } catch (IOException | RuntimeException e) {
            if (file != null) files.delete(file, null, null);
            return null;
        }
    }
}
