<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import * as api from "@/lib/backend/api";
import { formatError } from "@/lib/backend/errorUtils";
import { KINGBASE_OBJECT_PRIVILEGES, kingbaseObjectGrantSql, kingbaseObjectPrivilegesSql, kingbaseObjectRevokeSql, parseKingbaseObjectPrivileges, type KingbaseObjectType } from "@/lib/database/kingbaseUserAdmin";

const props = defineProps<{ connectionId: string; role: string; defaultDatabase?: string }>();
const emit = defineEmits<{ preview: [payload: { sql: string; danger?: boolean }] }>();
const open = defineModel<boolean>("open", { required: true });
const { t } = useI18n();

const objectTypes: KingbaseObjectType[] = ["DATABASE", "SCHEMA", "TABLE", "VIEW", "SEQUENCE", "FUNCTION", "PROCEDURE", "PACKAGE"];
const objectType = ref<KingbaseObjectType>("TABLE");
const schema = ref("public");
const objectName = ref("");
const selectedPrivileges = ref<string[]>([]);
const grantOption = ref(false);
const levels = ref<Record<string, number>>();
const loading = ref(false);
const error = ref("");
let requestId = 0;

const availablePrivileges = computed(() => KINGBASE_OBJECT_PRIVILEGES[objectType.value]);
const needsSchema = computed(() => objectType.value !== "DATABASE");
const selectionValid = computed(() => !!props.role && objectName.value.trim() !== "" && (!needsSchema.value || schema.value.trim() !== "") && selectedPrivileges.value.length > 0);
const levelLabels = computed(() => ({ 0: t("kingbaseRole.levelNone"), 1: t("kingbaseRole.levelGranted"), 2: t("kingbaseRole.levelGrantOption") }) as Record<number, string>);

function togglePrivilege(privilege: string) {
  const next = new Set(selectedPrivileges.value);
  if (next.has(privilege)) next.delete(privilege);
  else next.add(privilege);
  selectedPrivileges.value = Array.from(next);
}

function loadLevels() {
  const name = objectName.value.trim();
  const targetSchema = needsSchema.value ? schema.value.trim() : undefined;
  if (!name || (needsSchema.value && !targetSchema)) {
    levels.value = undefined;
    return;
  }
  const request = ++requestId;
  loading.value = true;
  error.value = "";
  void (async () => {
    try {
      const result = await api.executeQuery(props.connectionId, "", kingbaseObjectPrivilegesSql({ member: props.role, objectType: objectType.value, schema: targetSchema, name }), undefined, undefined, { maxRows: 50 });
      if (request !== requestId) return;
      if (result.execution_error) throw new Error(result.error?.detail ?? result.error?.code ?? t("kingbaseRole.loadFailed"));
      levels.value = parseKingbaseObjectPrivileges(result);
    } catch (loadError) {
      if (request !== requestId) return;
      levels.value = undefined;
      error.value = formatError(loadError);
    } finally {
      if (request === requestId) loading.value = false;
    }
  })();
}

function emitSql(build: () => string, danger: boolean) {
  if (!selectionValid.value) return;
  try {
    emit("preview", { sql: build(), danger });
    open.value = false;
  } catch (buildError) {
    error.value = formatError(buildError);
  }
}

function grant() {
  emitSql(
    () =>
      kingbaseObjectGrantSql({
        member: props.role,
        objectType: objectType.value,
        schema: needsSchema.value ? schema.value.trim() : undefined,
        name: objectName.value.trim(),
        privileges: selectedPrivileges.value,
        grantOption: grantOption.value,
      }),
    false,
  );
}

function revoke() {
  emitSql(
    () =>
      kingbaseObjectRevokeSql({
        member: props.role,
        objectType: objectType.value,
        schema: needsSchema.value ? schema.value.trim() : undefined,
        name: objectName.value.trim(),
        privileges: selectedPrivileges.value,
      }),
    true,
  );
}

watch(
  [open, () => props.role, () => props.defaultDatabase],
  () => {
    if (!open.value) {
      requestId++;
      return;
    }
    objectType.value = "TABLE";
    schema.value = props.defaultDatabase?.trim() || "public";
    objectName.value = "";
    selectedPrivileges.value = [...KINGBASE_OBJECT_PRIVILEGES.TABLE].slice(0, 1);
    grantOption.value = false;
    levels.value = undefined;
    error.value = "";
  },
  { immediate: true },
);

watch(objectType, () => {
  selectedPrivileges.value = [];
  grantOption.value = false;
  levels.value = undefined;
});

watch([schema, objectName], () => {
  levels.value = undefined;
  error.value = "";
});
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-lg">
      <DialogHeader>
        <DialogTitle>{{ t("kingbaseRole.objectTitle") }} · {{ role }}</DialogTitle>
      </DialogHeader>
      <div class="grid gap-3">
        <label class="grid gap-1 text-xs">
          {{ t("kingbaseRole.objectType") }}
          <Select v-model="objectType">
            <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent position="popper">
              <SelectItem v-for="type in objectTypes" :key="type" :value="type">{{ t(`kingbaseRole.objectTypes.${type}`) }}</SelectItem>
            </SelectContent>
          </Select>
        </label>
        <label v-if="needsSchema" class="grid gap-1 text-xs">
          {{ t("userAdmin.schema") }}
          <Input v-model="schema" class="h-8 text-xs" placeholder="public" />
        </label>
        <label class="grid gap-1 text-xs">
          {{ t("kingbaseRole.objectName") }}
          <Input v-model="objectName" class="h-8 text-xs" :placeholder="t(`kingbaseRole.objectPlaceholder.${objectType}`)" />
        </label>
        <div class="flex items-center justify-between text-xs font-medium">
          {{ t("userAdmin.privileges") }}
          <Button variant="ghost" size="sm" class="h-6 px-2 text-[11px]" :disabled="loading" @click="loadLevels">{{ t("kingbaseRole.loadCurrent") }}</Button>
        </div>
        <div class="grid grid-cols-2 gap-1.5">
          <button
            v-for="privilege in availablePrivileges"
            :key="privilege"
            type="button"
            class="flex h-7 items-center justify-between gap-1.5 rounded-md border px-2 text-left text-[11px] hover:bg-accent"
            :class="selectedPrivileges.includes(privilege) ? 'border-primary bg-primary/10 text-primary' : 'bg-background'"
            @click="togglePrivilege(privilege)"
          >
            <span class="truncate">{{ privilege }}</span>
            <span v-if="levels && levels[privilege]" class="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">{{ levelLabels[levels[privilege]] }}</span>
          </button>
        </div>
        <label class="flex items-start gap-2 text-xs leading-4">
          <input v-model="grantOption" type="checkbox" class="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary" />
          <span class="min-w-0 flex-1">
            {{ t("userAdmin.grantOption") }}
            <span class="mt-0.5 block text-[10px] text-muted-foreground">{{ t("userAdmin.grantOptionHint") }}</span>
          </span>
        </label>
        <p v-if="loading" class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.loading") }}</p>
        <p v-else-if="error" class="text-[11px] text-destructive">{{ error }}</p>
        <p v-else-if="levels" class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.currentLoaded") }}</p>
      </div>
      <DialogFooter>
        <Button variant="outline" :disabled="!selectionValid" @click="revoke">{{ t("userAdmin.revoke") }}</Button>
        <Button :disabled="!selectionValid" @click="grant">{{ t("userAdmin.grant") }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
