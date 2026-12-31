<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Trash2 } from "@lucide/vue";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import * as api from "@/lib/backend/api";
import { formatError } from "@/lib/backend/errorUtils";
import { kingbaseGrantRoleMembershipSql, kingbaseRevokeRoleMembershipSql, kingbaseRoleHoldersSql, kingbaseRoleMembershipsSql, parseKingbaseRoleMemberships, type KingbaseRoleMembership } from "@/lib/database/kingbaseUserAdmin";

const props = defineProps<{ connectionId: string; role: string }>();
const emit = defineEmits<{ preview: [payload: { sql: string; danger?: boolean }] }>();
const open = defineModel<boolean>("open", { required: true });
const { t } = useI18n();

const memberships = ref<KingbaseRoleMembership[]>([]);
const holders = ref<KingbaseRoleMembership[]>([]);
const roleToGrant = ref("");
const adminOption = ref(false);
const loading = ref(false);
const error = ref("");
let requestId = 0;

const canGrant = computed(() => roleToGrant.value.trim() !== "" && roleToGrant.value.trim() !== props.role);

async function runQuery(sql: string) {
  const result = await api.executeQuery(props.connectionId, "", sql, undefined, undefined, { maxRows: 500 });
  if (result.execution_error) throw new Error(result.error?.detail ?? result.error?.code ?? t("kingbaseRole.loadFailed"));
  return result;
}

async function load() {
  const request = ++requestId;
  loading.value = true;
  error.value = "";
  try {
    const [memberResult, holderResult] = await Promise.all([runQuery(kingbaseRoleMembershipsSql(props.role)), runQuery(kingbaseRoleHoldersSql(props.role))]);
    if (request !== requestId) return;
    memberships.value = parseKingbaseRoleMemberships(memberResult);
    holders.value = parseKingbaseRoleMemberships(holderResult);
  } catch (loadError) {
    if (request !== requestId) return;
    memberships.value = [];
    holders.value = [];
    error.value = formatError(loadError);
  } finally {
    if (request === requestId) loading.value = false;
  }
}

function grant() {
  if (!canGrant.value) return;
  emit("preview", { sql: kingbaseGrantRoleMembershipSql(roleToGrant.value.trim(), props.role, adminOption.value) });
  open.value = false;
}

function revoke(membership: KingbaseRoleMembership) {
  emit("preview", { sql: kingbaseRevokeRoleMembershipSql(membership.role, props.role, membership.adminOption), danger: true });
  open.value = false;
}

watch(
  [open, () => props.role, () => props.connectionId],
  () => {
    if (!open.value) {
      requestId++;
      return;
    }
    roleToGrant.value = "";
    adminOption.value = false;
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle>{{ t("kingbaseRole.membersTitle") }} · {{ role }}</DialogTitle>
      </DialogHeader>
      <div class="grid max-h-[60vh] gap-3 overflow-auto pr-1">
        <p v-if="loading" class="text-xs text-muted-foreground">{{ t("kingbaseRole.loading") }}</p>
        <p v-else-if="error" class="text-xs text-destructive">{{ error }}</p>
        <template v-else>
          <div class="grid gap-1">
            <div class="text-xs font-medium">{{ t("kingbaseRole.memberOf") }}</div>
            <p v-if="memberships.length === 0" class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.memberOfEmpty") }}</p>
            <div v-for="membership in memberships" :key="membership.role" class="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
              <span class="min-w-0 flex-1 truncate">{{ membership.role }}</span>
              <span v-if="membership.adminOption" class="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">{{ t("userAdmin.adminOption") }}</span>
              <Button variant="ghost" size="sm" class="h-6 w-6 shrink-0 p-0" :title="t('userAdmin.revoke')" @click="revoke(membership)">
                <Trash2 class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div class="grid gap-1">
            <div class="text-xs font-medium">{{ t("kingbaseRole.holders") }}</div>
            <p v-if="holders.length === 0" class="text-[11px] text-muted-foreground">{{ t("kingbaseRole.holdersEmpty") }}</p>
            <div v-for="holder in holders" :key="holder.role" class="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
              <span class="min-w-0 flex-1 truncate">{{ holder.role }}</span>
              <span v-if="holder.adminOption" class="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">{{ t("userAdmin.adminOption") }}</span>
            </div>
          </div>
          <div class="grid gap-2 rounded-md border p-2">
            <label class="grid gap-1 text-xs">
              {{ t("kingbaseRole.addMember") }}
              <Input v-model="roleToGrant" class="h-8 text-xs" :placeholder="t('userAdmin.memberRole')" />
            </label>
            <label class="flex items-center gap-2 text-xs">
              <input v-model="adminOption" type="checkbox" class="h-3.5 w-3.5 accent-primary" />
              {{ t("userAdmin.adminOption") }}
            </label>
          </div>
        </template>
      </div>
      <DialogFooter>
        <Button variant="outline" :disabled="loading" @click="load">{{ t("grid.refresh") }}</Button>
        <Button :disabled="!canGrant" @click="grant">{{ t("userAdmin.grant") }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
