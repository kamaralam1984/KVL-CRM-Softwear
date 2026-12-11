package com.kvlbusinesssolutions.deviceagent;

/** Tiny shared flag for whether the phone is currently locked to company apps (kiosk / lock-task). */
public final class KioskState {
    private static volatile boolean locked = false;
    private KioskState() {}
    public static boolean isLocked() { return locked; }
    static void set(boolean v) { locked = v; }
}
