package se.jio.orderportal;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PPLoginPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
