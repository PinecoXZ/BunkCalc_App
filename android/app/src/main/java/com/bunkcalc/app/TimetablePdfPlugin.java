package com.bunkcalc.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;

@CapacitorPlugin(name = "TimetablePdf")
public class TimetablePdfPlugin extends Plugin {

  private static final int MAX_BASE64_PDF_CHARS = 22_000_000;
  private static final int MAX_RENDER_PAGES = 20;

  @PluginMethod
  public void renderPdfPages(PluginCall call) {
    String base64Pdf = call.getString("base64Pdf");
    int maxPages = Math.min(MAX_RENDER_PAGES, Math.max(1, call.getInt("maxPages", 10)));
    if (base64Pdf == null || base64Pdf.isEmpty()) {
      call.reject("Missing PDF payload");
      return;
    }
    if (base64Pdf.length() > MAX_BASE64_PDF_CHARS) {
      call.reject("PDF payload exceeds maximum supported size.");
      return;
    }

    File tempFile = null;
    ParcelFileDescriptor pfd = null;
    PdfRenderer renderer = null;

    try {
      byte[] pdfBytes = Base64.decode(base64Pdf, Base64.DEFAULT);
      tempFile = File.createTempFile("timetable_", ".pdf", getContext().getCacheDir());
      try (FileOutputStream fos = new FileOutputStream(tempFile)) {
        fos.write(pdfBytes);
      }

      pfd = ParcelFileDescriptor.open(tempFile, ParcelFileDescriptor.MODE_READ_ONLY);
      renderer = new PdfRenderer(pfd);

      int totalPages = renderer.getPageCount();
      int renderCount = Math.min(totalPages, maxPages);
      JSArray pagesArray = new JSArray();

      for (int i = 0; i < renderCount; i++) {
        PdfRenderer.Page page = renderer.openPage(i);
        try {
          int rawW = Math.max(1, page.getWidth());
          int rawH = Math.max(1, page.getHeight());
          float scale = Math.min(2.0f, 1600.0f / Math.max(rawW, rawH));
          int outW = Math.max(1, Math.round(rawW * scale));
          int outH = Math.max(1, Math.round(rawH * scale));

          Bitmap bitmap = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
          try {
            Canvas canvas = new Canvas(bitmap);
            canvas.drawColor(Color.WHITE);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, baos);
            String base64Jpeg = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);

            JSObject pageObj = new JSObject();
            pageObj.put("base64Jpeg", base64Jpeg);
            pagesArray.put(pageObj);
          } finally {
            bitmap.recycle();
          }
        } finally {
          page.close();
        }
      }

      JSObject ret = new JSObject();
      ret.put("totalPages", totalPages);
      ret.put("renderedPages", renderCount);
      ret.put("pages", pagesArray);
      call.resolve(ret);
    } catch (Exception e) {
      call.reject("Failed to render PDF pages: " + e.getMessage(), e);
    } finally {
      try {
        if (renderer != null) renderer.close();
      } catch (Exception ignored) {}
      try {
        if (pfd != null) pfd.close();
      } catch (Exception ignored) {}
      if (tempFile != null && tempFile.exists()) {
        //noinspection ResultOfMethodCallIgnored
        tempFile.delete();
      }
    }
  }
}
