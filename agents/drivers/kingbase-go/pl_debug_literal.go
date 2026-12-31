package main

import (
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
)

// plDebugTypedOffer 是启动对话框 typedValue 的公共外壳：kind 决定 value 的形状。
type plDebugTypedOffer struct {
	Kind  string          `json:"kind"`
	Value json.RawMessage `json:"value"`
}

// plDebugTypedLiteral 把启动对话框的 typedValue 渲染成 KES 可直接执行的 SQL 字面量。
// 未识别的 kind（record/collection/object 等复合值）返回 false，交给调用方按普通
// 字符串处理，避免把结构化输入静默写成错误的值。
func plDebugTypedLiteral(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 {
		return "", false
	}
	var typed plDebugTypedOffer
	if json.Unmarshal(raw, &typed) != nil {
		return "", false
	}
	kind := strings.ToLower(strings.TrimSpace(typed.Kind))
	switch kind {
	case "boolean":
		return plDebugTypedBoolean(typed.Value)
	case "number":
		return plDebugTypedNumber(typed.Value)
	case "binary_float", "binary_double":
		return plDebugTypedNumber(typed.Value)
	case "date", "timestamp", "text", "clob", "nclob":
		return plDebugTypedText(typed.Value)
	case "timestamp_tz":
		return plDebugTypedTimestampTZ(typed.Value)
	case "timestamp_ltz":
		return plDebugTypedTimestampLTZ(typed.Value)
	case "blob", "raw":
		return plDebugTypedBinary(typed.Value)
	}
	return "", false
}

func plDebugTypedBoolean(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "null" {
		return "NULL", true
	}
	var flag bool
	if json.Unmarshal(raw, &flag) != nil {
		return "", false
	}
	if flag {
		return "TRUE", true
	}
	return "FALSE", true
}

func plDebugTypedNumber(raw json.RawMessage) (string, bool) {
	value := plDebugTypedString(raw)
	if value == "" {
		return "NULL", true
	}
	trimmed := strings.TrimSpace(value)
	if isNumericLiteral(trimmed) {
		return trimmed, true
	}
	return quotePLDebugString(trimmed), true
}

func plDebugTypedText(raw json.RawMessage) (string, bool) {
	value := plDebugTypedString(raw)
	if value == "" {
		return "NULL", true
	}
	return quotePLDebugString(value), true
}

// plDebugTypedTimestampTZ 还原带时区的时间戳：有 region 用 region 字面量，
// 否则拼接 offset，让 KES 按 timestamptz 解析。
func plDebugTypedTimestampTZ(raw json.RawMessage) (string, bool) {
	var value struct {
		Local  string  `json:"local"`
		Offset string  `json:"offset"`
		Region *string `json:"region"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	text := strings.TrimSpace(value.Local)
	if text == "" {
		return "NULL", true
	}
	if value.Region != nil && strings.TrimSpace(*value.Region) != "" {
		return quotePLDebugString(text + " " + strings.TrimSpace(*value.Region)), true
	}
	if offset := strings.TrimSpace(value.Offset); offset != "" && !strings.HasSuffix(text, offset) {
		text += offset
	}
	return quotePLDebugString(text), true
}

func plDebugTypedTimestampLTZ(raw json.RawMessage) (string, bool) {
	var value struct {
		Instant string `json:"instant"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	text := strings.TrimSpace(value.Instant)
	if text == "" {
		return "NULL", true
	}
	return quotePLDebugString(text), true
}

// plDebugTypedBinary 把 base64 输入渲染成 bytea 字面量。BLOB / RAW 参数在 KES 上
// 通过 bytea 传输，直接写字符串会把二进制内容按文本编码破坏掉。
func plDebugTypedBinary(raw json.RawMessage) (string, bool) {
	var value struct {
		Encoding string `json:"encoding"`
		Data     string `json:"data"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	data := strings.TrimSpace(value.Data)
	if data == "" {
		return "NULL", true
	}
	if !strings.EqualFold(strings.TrimSpace(value.Encoding), "base64") {
		return "", false
	}
	decoded, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return "", false
	}
	return quotePLDebugString(`\x` + hex.EncodeToString(decoded)) + "::bytea", true
}

// plDebugTypedString 读取 typedValue 的字符串载荷；指针类型与 null 都返回空串。
func plDebugTypedString(raw json.RawMessage) string {
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "null" {
		return ""
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var number json.Number
	if json.Unmarshal(raw, &number) == nil {
		return number.String()
	}
	return ""
}

// quotePLDebugString 转义单引号，保证拼进 CALL 的值不会截断语句。
func quotePLDebugString(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}
