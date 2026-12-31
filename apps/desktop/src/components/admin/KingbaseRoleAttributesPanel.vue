<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import * as api from "@/lib/backend/api";
import { formatError } from "@/lib/backend/errorUtils";
import {
  KINGBASE_ROLE_ATTRIBUTE_FLAGS,
  kingbaseAlterRoleAttributesSql,
  kingbaseRoleAttributesChanged,
  kingbaseRoleAttributesFallbackSql,
  kingbaseRoleAttributesSql,
  parseKingbaseRoleAttributes,
  validKingbaseConnectionLimit,
  validKingbaseValidUntil,
  type KingbaseRoleAttributes,
} from "@/lib/database/kingbaseUserAdmin";

const props = defineProps<{ connectionId: string; role: string }>();
const emit = defineEmits<{ preview: [payload: { sql: string; danger?: boolean }] }>();
const open = defineModel<boolean>("open", { required: true });
const { t } = useI18n();

const loaded = ref<KingbaseRoleAttributes>();
const draft = ref<KingbaseRoleAttributes>();
const loading = ref(false);
const error = ref("");
let requestId = 0;

async function runQuery(sql: string) {
  const result = await api.executeQuery(props.connectionId, "", sql, undefined, undefined, { maxRows: 10 });
  if (result.execution_error) throw new Error(result.error?.detail ?? result.error?.code ?? t("kingbaseRole.loadFailed"));
  return result;
}

async function load() {
  const request = ++requestId;
  loading.value = true;
  error.value = "";
  try {
    let result;
    try {
      result = await runQuery(kingbaseRoleAttributesSql(props.role));
    } catch {
      // 旧版本 KES 的 sys_roles 缺少部分属性列时退回已验证的列集合。
      result = await runQuery(kingbaseRoleAttributesFallbackSql(props.role));
    }
    if (request !== requestId) return;
    const parsed = parseKingbaseRoleAttributes(result);
    if (!parsed) throw new Error(t("kingbaseRole.roleMissing", { role: props.role }));
    loaded.value = parsed;
    draft.value = { ...parsed };
  } catch (loadError) {
    if (request !== requestId) return;
    loaded.value = undefined;
    draft.value = undefined;
    error.value = formatError(loadError);
  } finally {
    if (request === requestId) loading.value = false;
  }
}

const connectionLimitValid = computed(() => !!draft.value && validKingbaseConnectionLimit(draft.value.connectionLimit));
const validUntilValid = computed(() => !!draft.value && validKingbaseValidUntil(draft.value.validUntil));
const dirty = computed(() => !!draft.value && !!loaded.value && kingbaseRoleAttributesChanged(loaded.value, draft.value));
const canPreview = computed(() => dirty.value && connectionLimitValid.value && validUntilValid.value);

function setConnectionLimit(value: string | number) {
  if (!draft.value) return;
  const text = String(value).trim();
  draft.value.connectionLimit = text === "" ? -1 : Number(text);
}

function preview() {
  if (!draft.value || !canPreview.value) return;
  emit("preview", { sql: kingbaseAlterRoleAttributesSql(props.role, draft.value), danger: true });
  open.value = false;
}

watch(
  [open, () => props.role, () => props.connectionId],
  () => {
    if (!open.value) {
      requestId++;
      return;
    }
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle>{{ t("kingbaseRole.attributesTitle") }} · {{ role }}</DialogTitle>
      </DialogHeader>
      <div class="grid gap-3">
        <p v-if="loading" class="text-xs text-muted-foreground">{{ t("kingbaseRole.loading") }}</p>
        <p v-else-if="error" class="text-xs text-destructive">{{ error }}</p>
        <template v-else-if="draft">
          <div class="grid grid-cols-2 gap-1.5">
            <label v-for="flag in KINGBASE_ROLE_ATTRIBUTE_FLAGS" :key="flag.key" class="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
              <input v-model="draft[flag.key]" type="checkbox" class="h-3.5 w-3.5 accent-primary" />
              {{ t(`kingbaseRole.attribute.${flag.key}`) }}
            </label>
          </div>
          <label class="grid gap-1 text-xs">
            {{ t("kingbaseRole.connectionLimit") }}
            <Input :model-value="String(draft.connectionLimit)" inputmode="numeric" class="h-8 text-xs" :aria-invalid="!connectionLimitValid" @update:model-value="setConnectionLimit" />
            <span class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.connectionLimitHint") }}</span>
          </label>
          <label class="grid gap-1 text-xs">
            {{ t("kingbaseRole.validUntil") }}
            <Input v-model="draft.validUntil" class="h-8 text-xs" placeholder="2027-01-01 00:00:00" :aria-invalid="!validUntilValid" />
            <span class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.validUntilHint") }}</span>
          </label>
          <p v-if="!canPreview && (connectionLimitValid === false || validUntilValid === false)" class="text-[11px] text-destructive">{{ t("kingbaseRole.invalidInput") }}</p>
        </template>
        <p v-if="draft && !dirty" class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.noChanges") }}</p>
      </div>
      <DialogFooter>
        <Button variant="outline" :disabled="loading" @click="load">{{ t("grid.refresh") }}</Button>
        <Button :disabled="!canPreview" @click="preview">{{ t("userAdmin.previewSql") }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
