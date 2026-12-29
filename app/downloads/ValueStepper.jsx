import '../assets/Inter-Regular.ttf';
import { Button2 } from '../ui/Button.jsx';
import { colors } from '../ui/colors.js';
import { Text, View } from '@ps5-react/core';

const LABEL = { fontFamily: "Inter-Regular", fontSize: 21, lineHeight: 30, color: colors.muted };
const VALUE = { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, lineHeight: 46, color: colors.fg };

/** A value with a button above it that raises it and one below that lowers it. */
export function ValueStepper({ focusKey, label, value, width, onStep }) {
  const raise = () => onStep(1);
  const lower = () => onStep(-1);
  return (
    <View style={{ width, alignItems: "center", gap: 12 }}>
      <Text style={LABEL}>{label}</Text>
      <Button2 size="icon" icon="chevronUp" focusKey={`${focusKey}:up`} onPress={raise} />
      <Text style={VALUE}>{value}</Text>
      <Button2 size="icon" icon="chevronDown" focusKey={`${focusKey}:down`} onPress={lower} />
    </View>
  );
}
