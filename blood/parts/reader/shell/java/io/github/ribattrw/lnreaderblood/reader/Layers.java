package io.github.ribattrw.lnreaderblood.reader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Rect;
import android.os.Build;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceView;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.EditText;
import android.widget.FrameLayout;
import java.lang.ref.WeakReference;
import org.bloodlang.ui.BloodView;

/**
 * The reader's web page under Blood's screen. While a page is open, Blood's surface lies above the window and is
 * clear where Blood draws nothing; a finger goes to Blood where Blood says it drew something, and to the page
 * everywhere else.
 */
@SuppressLint("ViewConstructor")
public final class Layers extends FrameLayout {
    /** LNReader's drawer opens for a finger that starts this near the edge, after this much of a pull. */
    private static final float EDGE = 32, PULL = 5;

    private static WeakReference<Layers> shown = new WeakReference<>(null);

    /** The app lock stands over everything. */
    private static boolean shut;

    final Activity activity;
    final BloodView blood;
    private final float density;
    private View page;
    private boolean open, all = true, keys;
    /** "edge" when a pull from the edge opens the drawer, "open" when a pull closes it, or "". */
    private String drawer = "";
    /** The app reads from right to left, so the drawer comes from the right edge. */
    private boolean turned;
    private float[] rects = {}, over = {};
    /** This finger came down on something Blood drew over Android's editor. */
    private boolean onOver;
    /** Blood's one field of Android's, shown over whatever field has the keyboard. */
    private final EditText field;
    /** Where the finger came down while it may still scroll the page under a field longer than its room, or null. */
    private MotionEvent held;
    private View target;
    private boolean mayPull, pulling;
    private float downX, downY;
    private VelocityTracker pace;

    public Layers(Activity activity, BloodView blood) {
        super(activity);
        this.activity = activity;
        this.blood = blood;
        density = getResources().getDisplayMetrics().density;
        field = fieldOf(blood);
        addView(blood, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        shown = new WeakReference<>(this);
    }

    static Layers shown() { return shown.get(); }

    /** Takes the page from sight, so that TalkBack and the keyboard do not reach it behind the app lock either. */
    public static void shut(boolean on) {
        shut = on;
        Layers layers = shown();
        if (layers == null || layers.page == null) return;
        layers.page.setVisibility(on ? INVISIBLE : VISIBLE);
        if (on) layers.blood.requestFocus();
    }

    void open(boolean now) {
        if (open == now) return;
        open = now;
        all = true;
        keys = false;
        drawer = "";
        SurfaceView surface = (SurfaceView) blood.getChildAt(0);
        // Before Android 11 the order of a surface is read only when it is made.
        if (Build.VERSION.SDK_INT < 30) surface.setVisibility(INVISIBLE);
        if (now) surface.setZOrderOnTop(true); else surface.setZOrderMediaOverlay(true);
        if (Build.VERSION.SDK_INT < 30) surface.setVisibility(VISIBLE);
        if (!now) blood.requestFocus();
    }

    void put(View web) {
        if (page != null) removeView(page);
        page = web;
        if (web != null) web.setVisibility(shut ? INVISIBLE : VISIBLE);
        if (target != blood) target = null;
        if (web != null) addView(web, 0, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        if (findFocus() == null) blood.requestFocus();
    }

    /** Leaves {@code above} and {@code below}, in dp, to Blood: a preview fills only part of the screen. */
    void margins(double above, double below) {
        if (page == null) return;
        LayoutParams at = (LayoutParams) page.getLayoutParams();
        int top = (int) Math.round(above * density), bottom = (int) Math.round(below * density);
        if (at.topMargin == top && at.bottomMargin == bottom) return;
        at.topMargin = top;
        at.bottomMargin = bottom;
        page.setLayoutParams(at);
    }

    /** Hands {@code e} on with its place counted from the corner of {@code to}. */
    private static boolean pass(MotionEvent e, View to, boolean hover) {
        float x = -to.getLeft(), y = -to.getTop();
        e.offsetLocation(x, y);
        boolean took = hover ? to.dispatchGenericMotionEvent(e) : to.dispatchTouchEvent(e);
        e.offsetLocation(-x, -y);
        return took;
    }

    /** {@code rects} are left, top, right and bottom in dp. */
    void cover(boolean all, float[] rects, String drawer, boolean turned) {
        this.all = all;
        this.rects = rects;
        this.drawer = drawer;
        this.turned = turned;
    }

    /** {@code rects}, as in {@code cover}, are what Blood drew over the place of Android's editor. */
    void over(float[] rects) { over = rects; }

    void keys(boolean on) { keys = on; }

    /** How far a finger is from the edge that the drawer comes from. */
    private float across(float x) { return turned ? getWidth() - x : x; }

    private View under(MotionEvent e) {
        if (all || page == null) return blood;
        float x = e.getX() / density, y = e.getY() / density;
        return within(rects, x, y) ? blood : page;
    }

    private static boolean within(float[] rects, float x, float y) {
        for (int i = 0; i + 3 < rects.length; i += 4) {
            if (x >= rects[i] && y >= rects[i + 1] && x < rects[i + 2] && y < rects[i + 3]) return true;
        }
        return false;
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        int action = e.getActionMasked();
        if (!open) {
            if (action == MotionEvent.ACTION_DOWN) {
                onOver = within(over, e.getX() / density, e.getY() / density);
                letGo();
                downX = e.getX();
                downY = e.getY();
                if (!onOver && longer(downX, downY)) held = MotionEvent.obtain(e);
            } else if (held != null && scrolls(e)) {
                MotionEvent end = MotionEvent.obtain(e);
                end.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(end);
                end.recycle();
                onOver = true;
                blood.onTouchEvent(held);
                letGo();
            }
            // Blood's view asks its children first, and the editor among them would take the finger.
            return onOver ? blood.onTouchEvent(e) : super.dispatchTouchEvent(e);
        }
        if (action == MotionEvent.ACTION_DOWN) {
            target = under(e);
            downX = across(e.getX());
            downY = e.getY();
            pulling = false;
            if (pace == null) pace = VelocityTracker.obtain(); else pace.clear();
            mayPull = drawer.equals("open") || drawer.equals("edge") && downX <= EDGE * density;
            if (target == page) Page.tell("touch");
        }
        if (mayPull || pulling) pace.addMovement(e);
        if (pulling) {
            pull(e, action);
            return true;
        }
        if (mayPull && action == MotionEvent.ACTION_MOVE && begins(e)) {
            pulling = true;
            MotionEvent end = MotionEvent.obtain(e);
            end.setAction(MotionEvent.ACTION_CANCEL);
            if (target != null) pass(end, target, false);
            end.recycle();
            pull(e, action);
            return true;
        }
        return target != null && pass(e, target, false);
    }

    private static EditText fieldOf(BloodView blood) {
        for (int i = 0; i < blood.getChildCount(); i++) if (blood.getChildAt(i) instanceof EditText) return (EditText) blood.getChildAt(i);
        throw new AssertionError("Blood's view has no field");
    }

    private void letGo() {
        if (held != null) held.recycle();
        held = null;
    }

    /** Whether the place is in a field of several lines of which only a part is in sight. */
    private boolean longer(float x, float y) {
        Rect seen = field.getClipBounds();
        return field.getVisibility() == VISIBLE && (field.getInputType() & InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0 && seen != null && seen.height() < field.getHeight() && seen.contains(Math.round(x - field.getX()), Math.round(y - field.getY()));
    }

    /**
     * Whether the finger now scrolls the page under the field. Android's field takes every move up or down for
     * itself, though one as high as its words has nothing to scroll. A finger that rested first selects words.
     */
    private boolean scrolls(MotionEvent e) {
        if (e.getPointerCount() > 1 || e.getActionMasked() != MotionEvent.ACTION_MOVE || e.getEventTime() - e.getDownTime() >= ViewConfiguration.getLongPressTimeout()) {
            letGo();
            return false;
        }
        float x = Math.abs(e.getX() - downX), y = Math.abs(e.getY() - downY);
        return y > x && y > ViewConfiguration.get(activity).getScaledTouchSlop();
    }

    /**
     * Whether the finger has gone far enough to pull the drawer; the way counts from that limit, not from the place
     * of the move that passed it. While the app is busy a whole pull may come as a single move at its very end, with
     * or without the places before it, and the way would come to nothing.
     */
    private boolean begins(MotionEvent e) {
        if (e.getPointerCount() > 1) {
            mayPull = false;
            return false;
        }
        int past = e.getHistorySize();
        for (int i = 0; i <= past; i++) {
            float x = across(i < past ? e.getHistoricalX(i) : e.getX()), y = i < past ? e.getHistoricalY(i) : e.getY();
            float dx = (x - downX) / density;
            if (Math.abs(y - downY) / density <= PULL && Math.abs(dx) <= PULL) continue;
            mayPull = false;
            if (Math.abs(y - downY) / density > PULL || dx > 0 != drawer.equals("edge")) return false;
            downX += Math.copySign(PULL * density, dx);
            return true;
        }
        return false;
    }

    private void pull(MotionEvent e, int action) {
        boolean end = action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL;
        if (!end && action != MotionEvent.ACTION_MOVE) return;
        float speed = 0;
        if (end) {
            pulling = false;
            // Over the whole pull: Android guesses a move's place ahead of the finger, so the last step alone can
            // point backwards.
            pace.computeCurrentVelocity(1000);
            speed = pace.getXVelocity() / density * (turned ? -1 : 1);
        }
        Page.tell(end ? "drop" : "pull", "x", (across(e.getX()) - downX) / density, "speed", speed);
    }

    @Override public boolean dispatchHoverEvent(MotionEvent e) {
        return open ? pass(e, under(e), true) : super.dispatchHoverEvent(e);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (!open) return super.dispatchKeyEvent(e);
        int code = e.getKeyCode();
        // The page may have the keyboard, and Back is still the app's.
        if (code == KeyEvent.KEYCODE_BACK) return blood.dispatchKeyEvent(e);
        boolean turns = code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN
                || code == KeyEvent.KEYCODE_PAGE_UP || code == KeyEvent.KEYCODE_PAGE_DOWN;
        if (!keys || !turns || shut) return super.dispatchKeyEvent(e);
        if (e.getAction() == KeyEvent.ACTION_DOWN) {
            Page.tell("key", "name", code == KeyEvent.KEYCODE_VOLUME_UP ? "up" : code == KeyEvent.KEYCODE_VOLUME_DOWN ? "down"
                    : code == KeyEvent.KEYCODE_PAGE_UP ? "page_up" : "page_down");
        }
        return true;
    }
}
