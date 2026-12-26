package app.demoroom.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.SweepGradient;
import android.view.View;

/** Decorative print cropped to the edge of a listening sleeve or sign-in banner. */
final class VinylView extends View {
    private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path paper = new Path();
    private final SweepGradient sheen = new SweepGradient(0, 0,
            new int[]{0xff111115, 0xff434143, 0xff171619, 0xff121215, 0xff706c69, 0xff1a191c, 0xff111115},
            new float[]{0, .22f, .32f, .55f, .64f, .71f, 1});

    VinylView(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        setBackgroundColor(0xff232329);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float w = getWidth();
        float h = getHeight();
        paper.rewind();
        paper.moveTo(w * .32f, 0);
        paper.lineTo(w, 0);
        paper.lineTo(w, h);
        paper.lineTo(0, h);
        paper.close();
        ink.setColor(0xffff6436);
        canvas.drawPath(paper, ink);
        float radius = Math.max(w * .54f, h * .8f);
        canvas.translate(w * .09f + radius, h * .71f);
        ink.setShader(sheen);
        canvas.drawCircle(0, 0, radius, ink);
        ink.setShader(null);
        ink.setStyle(Paint.Style.STROKE);
        ink.setStrokeWidth(radius * .006f);
        ink.setColor(0x60000000);
        for (int i = 36; i < 99; i += 2) canvas.drawCircle(0, 0, radius * i / 100, ink);
        ink.setStyle(Paint.Style.FILL);
        ink.setColor(0xffff6837);
        canvas.drawCircle(0, 0, radius * .32f, ink);
        ink.setColor(0xff141416);
        canvas.drawCircle(0, 0, radius * .023f, ink);
    }
}
