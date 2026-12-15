import React from "react";
import { View, Text } from "react-native";
import { s, c } from "./ui";
export function SectionHeading({ children }: { children: string }) {
  return (
    <View style={s.row}>
      <Text
        accessibilityRole="header"
        style={[
          s.note,
          { letterSpacing: 1.4, fontWeight: "500", color: c.soft },
        ]}
      >
        {children}
      </Text>
      <View style={[s.rule, s.grow]} />
    </View>
  );
}
