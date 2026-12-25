package com.starscout.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * 接 PackageInstaller 的卸载结果。
 * 大屏上点「卸载」后系统会弹一次确认，用户按下去之后结果从这里回来，
 * 页面据此把列表里的那一行摘掉，而不是干等着看不出任何变化。
 */
public class PkgResultReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String pkg = intent.getStringExtra("pkg");
        if (pkg == null) pkg = intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME);
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        MainActivity act = MainActivity.current();
        if (act == null) return;
        act.onUninstallStatus(pkg == null ? "" : pkg, status);
    }
}
