package com.starscout.app;

import android.os.SystemClock;
import android.util.Log;

/**
 * 真机翻译基准：am start -n com.starscout.app/.MainActivity --ez bench true 触发。
 * 只用于测速与回归，不参与正常启动流程。
 */
final class MtBench {

    private static final String TAG = "StarScoutMT";

    private static final String[] SAMPLES = {
            // 短句 ~40 字符
            "A fast, minimal HTTP framework for Go.",
            // 中段 ~180 字符
            "StarScout is a clean-room GitHub browser that helps you discover open source apps. "
                    + "It supports favorites, offline translation, release notes and mirror acceleration.",
            // 长段 ~380 字符
            "This project is a collection of step-by-step guides for recreating our favorite technologies "
                    + "from scratch. Each guide explains the design, the data structures and the trade-offs "
                    + "behind a real system, so you can build a small working version yourself and understand "
                    + "how the pieces fit together."
    };

    private MtBench() {
    }

    static void run(final TranslationService svc) {
        new Thread(() -> {
            try {
                long p0 = SystemClock.elapsedRealtime();
                svc.prepare();
                long p1 = SystemClock.elapsedRealtime();
                Log.i(TAG, "bench prepare ms=" + (p1 - p0));
                svc.ensureLoadedIfPossible();
                Log.i(TAG, "bench load ms=" + (SystemClock.elapsedRealtime() - p1));
                for (int round = 0; round < 2; round++) {
                    for (int i = 0; i < SAMPLES.length; i++) {
                        long t0 = SystemClock.elapsedRealtime();
                        String out = null;
                        try {
                            out = svc.translateWithin(SAMPLES[i], 60000L);
                        } catch (Throwable t) {
                            Log.e(TAG, "bench fail", t);
                        }
                        long ms = SystemClock.elapsedRealtime() - t0;
                        Log.i(TAG, "bench r=" + round + " i=" + i
                                + " src=" + SAMPLES[i].length()
                                + " ms=" + ms
                                + " out=" + (out == null ? -1 : out.length())
                                + " text=" + (out == null ? "null" : out));
                    }
                }
                Log.i(TAG, "bench done");
            } catch (Throwable t) {
                Log.e(TAG, "bench error", t);
            }
        }, "starscout-bench").start();
    }
}
