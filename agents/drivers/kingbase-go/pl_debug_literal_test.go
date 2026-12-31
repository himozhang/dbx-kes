package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func debugParamOf(t *testing.T, raw string) plDebugParam {
	t.Helper()
	var param plDebugParam
	if err := json.Unmarshal([]byte(raw), &param); err != nil {
		t.Fatalf("unmarshal %s: %v", raw, err)
	}
	return param
}

func TestPLDebugSQLLiteralTypedBoolean(t *testing.T) {
	cases := map[string]string{
		`{"name":"p_flag","type":"boolean","mode":"IN","typedValue":{"kind":"boolean","value":true}}`:  "TRUE",
		`{"name":"p_flag","type":"boolean","mode":"IN","typedValue":{"kind":"boolean","value":false}}`: "FALSE",
		`{"name":"p_flag","type":"boolean","mode":"IN","typedValue":{"kind":"boolean","value":null}}`:  "NULL",
	}
	for raw, want := range cases {
		if got := plDebugSQLLiteral(debugParamOf(t, raw)); got != want {
			t.Errorf("%s => %q, want %q", raw, got, want)
		}
	}
}

func TestPLDebugSQLLiteralTypedDateAndTimestampStayQuoted(t *testing.T) {
	date := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_day","type":"DATE","mode":"IN","typedValue":{"kind":"date","value":"2026-01-02"}}`))
	if date != "'2026-01-02'" {
		t.Errorf("date literal = %q", date)
	}
	timestamp := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_at","type":"TIMESTAMP","mode":"IN","typedValue":{"kind":"timestamp","value":"2026-01-02 03:04:05"}}`))
	if timestamp != "'2026-01-02 03:04:05'" {
		t.Errorf("timestamp literal = %q", timestamp)
	}
	empty := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_at","type":"TIMESTAMP","mode":"IN","typedValue":{"kind":"timestamp","value":""}}`))
	if empty != "NULL" {
		t.Errorf("empty timestamp literal = %q, want NULL", empty)
	}
}

func TestPLDebugSQLLiteralTypedTimestampWithTimezone(t *testing.T) {
	offset := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_ts","type":"TIMESTAMP WITH TIME ZONE","mode":"IN","typedValue":{"kind":"timestamp_tz","value":{"local":"2026-01-02 03:04:05","offset":"+08:00","region":null}}}`))
	if offset != "'2026-01-02 03:04:05+08:00'" {
		t.Errorf("timestamptz with offset = %q", offset)
	}
	region := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_ts","type":"TIMESTAMP WITH TIME ZONE","mode":"IN","typedValue":{"kind":"timestamp_tz","value":{"local":"2026-01-02 03:04:05","offset":"+08:00","region":"Asia/Shanghai"}}}`))
	if region != "'2026-01-02 03:04:05 Asia/Shanghai'" {
		t.Errorf("timestamptz with region = %q", region)
	}
	local := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_ts","type":"TIMESTAMP WITH LOCAL TIME ZONE","mode":"IN","typedValue":{"kind":"timestamp_ltz","value":{"instant":"2026-01-02 03:04:05"}}}`))
	if local != "'2026-01-02 03:04:05'" {
		t.Errorf("timestampltz = %q", local)
	}
}

func TestPLDebugSQLLiteralTypedBinaryUsesByteaLiteral(t *testing.T) {
	// "hi" 的 base64 是 aGk=；直接拼成字符串会变成文本 'aGk='。
	blob := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_blob","type":"BLOB","mode":"IN","typedValue":{"kind":"blob","value":{"encoding":"base64","data":"aGk="}}}`))
	if blob != `'\x6869'::bytea` {
		t.Errorf("blob literal = %q", blob)
	}
	raw := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_raw","type":"RAW","mode":"IN","typedValue":{"kind":"raw","value":{"encoding":"base64","data":"aGk="}}}`))
	if raw != `'\x6869'::bytea` {
		t.Errorf("raw literal = %q", raw)
	}
	empty := plDebugSQLLiteral(debugParamOf(t, `{"name":"p_blob","type":"BLOB","mode":"IN","typedValue":{"kind":"blob","value":{"encoding":"base64","data":""}}}`))
	if empty != "NULL" {
		t.Errorf("empty blob literal = %q, want NULL", empty)
	}
}

func TestPLDebugSQLLiteralFallsBackToPlainValue(t *testing.T) {
	cases := map[string]string{
		`{"name":"p_n","type":"numeric","mode":"IN","value":"42"}`:                     "42",
		`{"name":"p_t","type":"text","mode":"IN","value":"O'Brien"}`:                   "'O''Brien'",
		`{"name":"p_t","type":"text","mode":"IN","value":null}`:                        "NULL",
		`{"name":"p_out","type":"text","mode":"OUT","value":"ignored"}`:                "NULL",
		`{"name":"p_null","type":"text","mode":"IN","inputState":"null","value":"x"}`:  "NULL",
		`{"name":"p_c","type":"my_record","mode":"IN","value":"x","typedValue":{"kind":"record","value":[]}}`: "'x'",
	}
	for raw, want := range cases {
		if got := plDebugSQLLiteral(debugParamOf(t, raw)); got != want {
			t.Errorf("%s => %q, want %q", raw, got, want)
		}
	}
}

func TestPLDebugSQLLiteralTypedNumberKeepsNonNumericQuoted(t *testing.T) {
	param := debugParamOf(t, `{"name":"p_n","type":"number","mode":"IN","typedValue":{"kind":"number","value":"1e3"}}`)
	if got := plDebugSQLLiteral(param); got != "1e3" {
		t.Errorf("numeric literal = %q", got)
	}
	text := debugParamOf(t, `{"name":"p_n","type":"number","mode":"IN","typedValue":{"kind":"number","value":"not-a-number"}}`)
	if got := plDebugSQLLiteral(text); got != "'not-a-number'" {
		t.Errorf("non numeric literal = %q", got)
	}
}

func TestBuildPLDebugCallSQLFunctionHasNoDual(t *testing.T) {
	call := buildPLDebugCallSQL("public", "", "calc_total", "FUNCTION", json.RawMessage(`[{"name":"p_id","type":"int","mode":"IN","value":"7"}]`))
	if call != "SELECT public.calc_total(7)" {
		t.Errorf("function call = %q", call)
	}
	if strings.Contains(call, "DUAL") {
		t.Errorf("function call must not depend on DUAL: %q", call)
	}
}

func TestBuildPLDebugCallSQLQualifiesPackageAndEscapes(t *testing.T) {
	call := buildPLDebugCallSQL("app", "order_pkg", "create_order", "PROCEDURE", json.RawMessage(`[{"name":"p_name","type":"text","mode":"IN","value":"a'b"}]`))
	if call != "CALL app.order_pkg.create_order('a''b')" {
		t.Errorf("package call = %q", call)
	}
	empty := buildPLDebugCallSQL("app", "", "do_work", "PROCEDURE", nil)
	if empty != "CALL app.do_work()" {
		t.Errorf("no-arg call = %q", empty)
	}
	if got := buildPLDebugCallSQL("app", "", "", "PROCEDURE", nil); got != "" {
		t.Errorf("missing object name should yield empty call, got %q", got)
	}
}

func TestPLDebugTargetOIDQueriesPrefersPackageScopedMatch(t *testing.T) {
	plans := plDebugTargetOIDQueries("sys_catalog", "sys", "app", "order_pkg", "create_order")
	if len(plans) != 4 {
		t.Fatalf("expected 4 candidate queries, got %d", len(plans))
	}
	first := plans[0]
	if !strings.Contains(first.SQL, "propackageid") || !strings.Contains(first.SQL, "sys_package") {
		t.Errorf("first plan must filter by package: %s", first.SQL)
	}
	if len(first.Args) != 3 || first.Args[0] != "create_order" || first.Args[1] != "app" || first.Args[2] != "order_pkg" {
		t.Errorf("first plan args = %#v", first.Args)
	}
	second := plans[1]
	if strings.Contains(second.SQL, "propackageid") {
		t.Errorf("second plan must fall back to name+schema: %s", second.SQL)
	}
	if len(second.Args) != 2 {
		t.Errorf("second plan args = %#v", second.Args)
	}
	if !strings.Contains(plans[2].SQL, "pg_catalog.pg_package") {
		t.Errorf("third plan must try pg catalog with package: %s", plans[2].SQL)
	}
	if !strings.Contains(plans[3].SQL, "pg_catalog.pg_proc") || strings.Contains(plans[3].SQL, "propackageid") {
		t.Errorf("last plan must be the loose pg lookup: %s", plans[3].SQL)
	}
}

func TestPLDebugTargetOIDQueriesOmitsPackageFilterForStandaloneRoutine(t *testing.T) {
	plans := plDebugTargetOIDQueries("pg_catalog", "pg", "public", "", "calc_total")
	if len(plans) != 2 {
		t.Fatalf("expected 2 candidate queries, got %d", len(plans))
	}
	for _, plan := range plans {
		if strings.Contains(plan.SQL, "propackageid") {
			t.Errorf("standalone routine must not filter by package: %s", plan.SQL)
		}
		if len(plan.Args) != 2 {
			t.Errorf("args = %#v", plan.Args)
		}
	}
}

func TestPLDebugUnattachedErrorNamesPackageMember(t *testing.T) {
	err := plDebugUnattachedError("app", "order_pkg", "create_order", errNoRowsForTest{})
	message := err.Error()
	for _, part := range []string{"app.order_pkg.create_order", "no rows"} {
		if !strings.Contains(message, part) {
			t.Errorf("error %q must mention %q", message, part)
		}
	}
}

type errNoRowsForTest struct{}

func (errNoRowsForTest) Error() string { return "no rows" }
