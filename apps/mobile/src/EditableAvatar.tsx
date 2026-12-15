import React, { useState, useRef, useEffect } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  StyleSheet,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { Camera, Images, Minus, Plus, X } from "lucide-react-native";
import * as Picker from "expo-image-picker";
import {
  ImageManipulator,
  SaveFormat,
  type ImageResult,
} from "expo-image-manipulator";
import * as fs from "expo-file-system/legacy";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar, Button, c, s, IconButton, QuietLink } from "./ui";
import { centered, frame, move, region, type Crop } from "./avatarCrop";
import type { Member } from "./model";
import { RequestError } from "./api";

async function discard(uri?: string) {
  if (uri && fs.cacheDirectory && uri.startsWith(fs.cacheDirectory))
    await fs.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

async function choosePhoto() {
  const result = await Picker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: false,
    quality: 1,
    exif: false,
  });
  if (result.canceled) return;
  const { uri, width, height, fileSize } = result.assets[0];
  try {
    if ((fileSize ?? 0) > 32 * 1024 * 1024 || width * height > 50000000)
      throw new RequestError(400, "照片过大，请选择较小的图片。");
    const context = ImageManipulator.manipulate(uri);
    if (Math.max(width, height) > 1600)
      context.resize(width > height ? { width: 1600 } : { height: 1600 });
    const image = await context.renderAsync();
    try {
      return await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.96 });
    } finally {
      image.release();
      context.release();
    }
  } finally {
    await discard(uri);
  }
}

async function encodePhoto(source: ImageResult, crop: Crop) {
  const context = ImageManipulator.manipulate(source.uri);
  const image = await context
    .crop(region(source, crop))
    .resize({ width: 256, height: 256 })
    .renderAsync();
  try {
    for (const quality of [0.88, 0.68]) {
      const result = await image.saveAsync({
        format: SaveFormat.JPEG,
        compress: quality,
        base64: true,
      });
      await discard(result.uri);
      const data = result.base64?.replace(/\s/g, "");
      if (data && data.length <= 109224)
        return "data:image/jpeg;base64," + data;
    }
    throw new RequestError(400, "照片压缩失败，请换一张试试。");
  } finally {
    image.release();
    context.release();
  }
}

type Props = {
  member?: Member;
  label?: string;
  photoId?: string | null;
  spaceId?: string;
  preview?: string | null;
  disabled?: boolean;
  onSave: (uri: string | null) => Promise<void>;
};

function touch(e: GestureResponderEvent) {
  const [a, b] = e.nativeEvent.touches;
  if (!a) return;
  return {
    x: b ? (a.pageX + b.pageX) / 2 : a.pageX,
    y: b ? (a.pageY + b.pageY) / 2 : a.pageY,
    span: b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0,
  };
}

function CropView({
  source,
  crop,
  set,
  diameter,
}: {
  source: ImageResult;
  crop: Crop;
  set: (next: Crop) => void;
  diameter: number;
}) {
  const begin = useRef<{
    x: number;
    y: number;
    span: number;
    crop: Crop;
  } | null>(null);
  const f = frame(source, crop);
  const pan = (e: GestureResponderEvent) => {
    const p = touch(e);
    if (!p) return;
    const start = begin.current;
    if (!start || !!p.span !== !!start.span) {
      begin.current = { ...p, crop };
      return;
    }
    const zoom = start.span
      ? (start.crop.zoom * p.span) / start.span
      : start.crop.zoom;
    set(
      move(
        source,
        start.crop,
        zoom,
        (p.x - start.x) / diameter,
        (p.y - start.y) / diameter,
      ),
    );
  };
  return (
    <View
      style={{
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
        overflow: "hidden",
        backgroundColor: c.faint,
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        begin.current = null;
        pan(e);
      }}
      onResponderMove={pan}
      onResponderTerminationRequest={() => false}
      onResponderRelease={() => {
        begin.current = null;
      }}
    >
      <Image
        source={{ uri: source.uri }}
        resizeMode="stretch"
        fadeDuration={0}
        style={{
          position: "absolute",
          width: f.width * diameter,
          height: f.height * diameter,
          left: (0.5 - f.width / 2 + f.x) * diameter,
          top: (0.5 - f.height / 2 + f.y) * diameter,
        }}
      />
    </View>
  );
}

export function EditableAvatar({
  member,
  label,
  photoId = member?.photoId,
  spaceId,
  preview,
  disabled,
  onSave,
}: Props) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<ImageResult>();
  const [crop, setCrop] = useState(centered);
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const alive = useRef(true);
  const { width, height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const diameter = Math.floor(
    Math.min(246, width - 84, Math.max(130, height * 0.32)),
  );
  const staged = !!member || spaceId !== undefined;
  const size = staged ? 92 : 74;
  const hasPhoto = preview === undefined ? !!photoId : !!preview;
  const original = {
    member,
    label,
    photoId,
    preview,
    spaceId,
    tone: staged ? undefined : ("mint" as const),
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      void discard(source?.uri);
    },
    [source?.uri],
  );
  const close = () => {
    setOpen(false);
    setSource(undefined);
    setClear(false);
    setError("");
    setCrop(centered);
  };
  async function perform(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (alive.current)
        setError(
          e instanceof RequestError
            ? e.message
            : "暂时无法处理照片，请重新选择或检查网络。",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const pick = () =>
    perform(async () => {
      const image = await choosePhoto();
      if (!image) return;
      if (!alive.current) {
        await discard(image.uri);
        return;
      }
      setSource(image);
      setClear(false);
      setCrop(centered);
    });
  const save = () =>
    perform(async () => {
      if (!clear && !source) return;
      await onSave(source ? await encodePhoto(source, crop) : null);
      if (alive.current) close();
    });
  const cancel = () => {
    if (!lock.current) close();
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          spaceId !== undefined
            ? "编辑空间头像"
            : member
              ? "编辑成员头像"
              : "编辑我的头像"
        }
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          s.center,
          { opacity: pressed ? 0.7 : 1, gap: 8 },
        ]}
      >
        <View>
          <Avatar {...original} size={size} />
          <View style={[s.center, styles.badge]}>
            <Camera color={c.card} size={15} strokeWidth={2.2} />
          </View>
        </View>
        {staged && <Text style={[s.note, { color: c.primary }]}>更换头像</Text>}
      </Pressable>
      <Modal
        transparent
        animationType="fade"
        visible={open}
        onRequestClose={cancel}
        statusBarTranslucent
      >
        <View style={styles.layer}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={cancel}
            accessible={false}
          />
          <View
            accessibilityViewIsModal
            style={[styles.sheet, { paddingBottom: Math.max(22, bottom + 12) }]}
          >
            <View style={s.between}>
              <Text style={s.heading}>
                {spaceId !== undefined
                  ? "空间头像"
                  : member
                    ? "成员头像"
                    : "我的头像"}
              </Text>
              <IconButton icon={X} label="取消" onPress={cancel} />
            </View>
            <ScrollView
              bounces={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ gap: 17, paddingVertical: 6 }}
            >
              <View style={[s.center, { gap: 12 }]}>
                {source ? (
                  <CropView
                    source={source}
                    set={setCrop}
                    crop={crop}
                    diameter={diameter}
                  />
                ) : (
                  <Avatar
                    {...original}
                    preview={clear ? null : preview}
                    size={Math.min(152, diameter)}
                  />
                )}
                {source ? (
                  <View style={[s.row, { gap: 18 }]}>
                    <IconButton
                      label="缩小"
                      icon={Minus}
                      onPress={() =>
                        setCrop(move(source, crop, crop.zoom - 0.25))
                      }
                    />
                    <QuietLink label="重置" onPress={() => setCrop(centered)} />
                    <IconButton
                      label="放大"
                      icon={Plus}
                      onPress={() =>
                        setCrop(move(source, crop, crop.zoom + 0.25))
                      }
                    />
                  </View>
                ) : null}
                <Text style={[s.note, { textAlign: "center" }]}>
                  {source
                    ? "拖动或双指缩放，调整圆框内的位置。"
                    : clear
                      ? "保存后将恢复默认头像。"
                      : spaceId !== undefined
                        ? "照片会随空间名称一起保存。"
                        : member
                          ? "照片会随成员档案一起保存。"
                          : "仅在围炉中显示，其他应用的头像不会改变。"}
                </Text>
              </View>
              {!!error && (
                <Text
                  accessibilityRole="alert"
                  style={[s.note, { color: c.warm }]}
                >
                  {error}
                </Text>
              )}
              {source || clear ? (
                <>
                  <Button
                    label={staged ? "使用此头像" : "保存头像"}
                    loading={busy}
                    onPress={save}
                  />
                  <QuietLink label="重新选择照片" onPress={pick} />
                </>
              ) : (
                <>
                  <Button
                    label="从相册选择"
                    icon={Images}
                    loading={busy}
                    onPress={pick}
                  />
                  {hasPhoto && (
                    <QuietLink
                      label="移除照片"
                      onPress={() => {
                        if (!busy) {
                          setClear(true);
                          setError("");
                        }
                      }}
                    />
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    right: -2,
    bottom: -1,
    width: 29,
    height: 29,
    borderRadius: 15,
    borderColor: c.paper,
    borderWidth: 2,
    backgroundColor: c.primary,
  },
  layer: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: c.scrim,
  },
  sheet: {
    width: "100%",
    maxWidth: 520,
    maxHeight: "90%",
    backgroundColor: c.paper,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingTop: 18,
    paddingHorizontal: 24,
    gap: 12,
  },
});
