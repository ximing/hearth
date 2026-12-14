import { DialogHost } from "../src/Dialog";
import { Slot } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={{ flex: 1, backgroundColor: "#FAF7F0" }}>
        <Slot />
      </SafeAreaView>
      <DialogHost />
    </SafeAreaProvider>
  );
}
