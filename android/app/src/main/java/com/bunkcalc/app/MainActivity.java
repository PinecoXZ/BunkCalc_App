package com.bunkcalc.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(TimetablePdfPlugin.class);
    registerPlugin(BunkWidgetPlugin.class);
    super.onCreate(savedInstanceState);
  }
}
