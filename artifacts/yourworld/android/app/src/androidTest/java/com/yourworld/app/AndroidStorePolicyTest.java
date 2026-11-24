package com.yourworld.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.provider.MediaStore;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.Arrays;
import java.util.List;

@RunWith(AndroidJUnit4.class)
public class AndroidStorePolicyTest {

    @SuppressWarnings("deprecation")
    @Test
    public void mergedAppManifestDoesNotRequestBroadMediaReadPermissions() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        PackageInfo packageInfo = context.getPackageManager().getPackageInfo(
                context.getPackageName(),
                PackageManager.GET_PERMISSIONS
        );
        List<String> requested = packageInfo.requestedPermissions == null
                ? java.util.Collections.emptyList()
                : Arrays.asList(packageInfo.requestedPermissions);

        assertFalse(requested.contains("android.permission.READ_MEDIA_IMAGES"));
        assertFalse(requested.contains("android.permission.READ_MEDIA_VIDEO"));
        assertFalse(requested.contains("android.permission.READ_MEDIA_VISUAL_USER_SELECTED"));
        assertFalse(requested.contains("android.permission.READ_EXTERNAL_STORAGE"));
    }

    @Test
    public void mergedAppManifestDisallowsCleartextTraffic() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        ApplicationInfo applicationInfo = context.getPackageManager().getApplicationInfo(
                context.getPackageName(),
                0
        );

        assertEquals(
                0,
                applicationInfo.flags & ApplicationInfo.FLAG_USES_CLEARTEXT_TRAFFIC
        );
    }

    @Test
    public void videoPickerUsesSystemPhotoPickerThenNarrowContentFallback() {
        List<Intent> modernPickers = VideoOptimizerPlugin.createVideoPickerIntents(33);
        assertEquals(2, modernPickers.size());
        assertEquals(MediaStore.ACTION_PICK_IMAGES, modernPickers.get(0).getAction());
        assertEquals("video/*", modernPickers.get(0).getType());
        assertTrue((modernPickers.get(0).getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0);
        assertEquals(Intent.ACTION_GET_CONTENT, modernPickers.get(1).getAction());
        assertEquals("video/*", modernPickers.get(1).getType());

        List<Intent> legacyPickers = VideoOptimizerPlugin.createVideoPickerIntents(32);
        assertEquals(1, legacyPickers.size());
        assertEquals(Intent.ACTION_GET_CONTENT, legacyPickers.get(0).getAction());
        assertEquals("video/*", legacyPickers.get(0).getType());
    }
}
