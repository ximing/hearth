// Foundation's field names and enum values are supplied by the server. The
// editor can only write a scalar described by the schema for the chosen model.
export type Protocol = { id: string; label: string };
export type Options = Record<string, string | number>;
export type Field = {
  key: string;
  label: string;
  description: string;
  type: "number" | "integer" | "enum";
  minimum?: number;
  maximum?: number;
  defaultValue?: number | string;
  values?: string[];
  labels?: Record<string, string>;
  conflictsWith?: string[];
  visibleWhen?: { key: string; values: (string | null)[] }[];
};
export type Schema = {
  protocol: string;
  allowedProtocols: string[];
  fields: Field[];
  notes: string[];
};
export type Draft = { protocol: string; values: Record<string, string> };

export function own<T>(source: Record<string, T> | undefined, key: string) {
  return source && Object.prototype.hasOwnProperty.call(source, key)
    ? source[key]
    : undefined;
}

export function initialDraft(options: Options = {}): Draft {
  const { protocol, ...fields } = options;
  return {
    protocol: typeof protocol === "string" ? protocol : "auto",
    values: Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, String(value)]),
    ),
  };
}

export function supportedSchema(schema: Schema) {
  if (
    !schema ||
    !Array.isArray(schema.fields) ||
    !Array.isArray(schema.notes) ||
    !Array.isArray(schema.allowedProtocols) ||
    !schema.allowedProtocols.includes("auto")
  )
    return false;
  const keys = new Set<string>();
  for (const f of schema.fields) {
    if (
      !f?.key ||
      !f.label ||
      keys.has(f.key) ||
      ["__proto__", "prototype", "constructor", "protocol"].includes(f.key) ||
      !["number", "integer", "enum"].includes(f.type) ||
      (f.type === "enum" &&
        (!Array.isArray(f.values) ||
          !f.values.length ||
          !f.values.every((x) => typeof x === "string" && x))) ||
      (f.conflictsWith && !Array.isArray(f.conflictsWith)) ||
      (f.visibleWhen &&
        (!Array.isArray(f.visibleWhen) ||
          !f.visibleWhen.every((c) => Array.isArray(c.values))))
    )
      return false;
    keys.add(f.key);
  }
  return true;
}

export function visible(f: Field, draft: Draft) {
  return (
    !f.visibleWhen ||
    f.visibleWhen.every((c) =>
      c.values.includes(own(draft.values, c.key) || null),
    )
  );
}

export function updateDraft(
  schema: Schema,
  draft: Draft,
  key: string,
  raw: string,
) {
  const field = schema.fields.find((f) => f.key === key);
  if (!field || !visible(field, draft)) return draft;
  const next = { protocol: draft.protocol, values: { ...draft.values } };
  if (raw.trim()) {
    next.values[key] = raw;
    for (const f of schema.fields) {
      if (
        field.conflictsWith?.includes(f.key) ||
        f.conflictsWith?.includes(key)
      )
        delete next.values[f.key];
    }
  } else delete next.values[key];
  // Cascading dependencies must not revive previously hidden overrides.
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of schema.fields) {
      if (own(next.values, f.key) !== undefined && !visible(f, next)) {
        delete next.values[f.key];
        changed = true;
      }
    }
  }
  return next;
}

export function valueLabel(f: Field, value: string | number) {
  return own(f.labels, String(value)) ?? String(value);
}

export function defaultLabel(f: Field) {
  return f.defaultValue === undefined
    ? "自动"
    : "自动 · " + valueLabel(f, f.defaultValue);
}

export function numberHint(f: Field) {
  const bounds =
    f.minimum !== undefined && f.maximum !== undefined
      ? f.minimum + " 到 " + f.maximum
      : f.minimum !== undefined
        ? "至少 " + f.minimum
        : f.maximum !== undefined
          ? "最多 " + f.maximum
          : "";
  return [bounds, f.type === "integer" ? "整数" : ""]
    .filter(Boolean)
    .join(" · ");
}

function parse(f: Field, raw: string) {
  if (f.type === "enum") return f.values?.includes(raw) ? raw : undefined;
  const input = raw.trim().replace(/[，,。]/, ".");
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) return;
  const value = Number(input);
  if (
    !Number.isFinite(value) ||
    (f.type === "integer" && !Number.isSafeInteger(value)) ||
    (f.minimum !== undefined && value < f.minimum) ||
    (f.maximum !== undefined && value > f.maximum)
  )
    return;
  return value;
}

export function sameDraft(a: Draft, b: Draft) {
  return (
    a.protocol === b.protocol &&
    Object.keys(a.values).length === Object.keys(b.values).length &&
    Object.entries(a.values).every(([key, v]) => own(b.values, key) === v)
  );
}

export function evaluateOptions(schema: Schema, draft: Draft) {
  const errors = new Map<string, string>();
  const options: Options =
    draft.protocol === "auto" ? {} : { protocol: draft.protocol };
  if (!schema.allowedProtocols.includes(draft.protocol))
    errors.set("protocol", "此模型不能使用当前协议，请重新选择。");
  for (const key of Object.keys(draft.values)) {
    const f = schema.fields.find((candidate) => candidate.key === key);
    if (!f || !visible(f, draft)) {
      errors.set("protocol", "已保存的选项不再适用。请恢复默认后重新设置。");
      continue;
    }
    if (
      f.conflictsWith?.some((other) => own(draft.values, other) !== undefined)
    ) {
      errors.set(key, "与其他设置冲突，请重新选择。");
      continue;
    }
    const value = parse(f, draft.values[key]);
    if (value === undefined)
      errors.set(
        key,
        f.type === "enum"
          ? "请选择可用的选项。"
          : "请输入有效的" +
              (f.type === "integer" ? "整数" : "数字") +
              "，或留空使用默认值。",
      );
    else options[key] = value;
  }
  return { errors, options: errors.size ? undefined : options };
}

export function modelPatch(version: string, model: string, options: Options) {
  return { version, modelOptions: { [model]: options } };
}
