<script setup lang="ts">
import { computed, type Component } from 'vue';
import { Heading } from '@warmsea/ui-vue';
import type {
  SettingsSectionSlotItem,
  WebShellService,
} from '@warmsea/octo-core/web';

export interface ResolvedSettingsSection {
  readonly id: string;
  readonly pluginId: string;
  readonly item: SettingsSectionSlotItem;
  readonly component: Component;
}

export interface SettingsViewProps {
  readonly sections: readonly ResolvedSettingsSection[];
  readonly activeSectionId?: string;
  readonly shell: WebShellService;
}

const props = defineProps<SettingsViewProps>();

const emit = defineEmits<{
  select: [sectionId: string];
}>();

interface SectionGroup {
  readonly label?: string;
  readonly items: ResolvedSettingsSection[];
}

const groupedSections = computed<readonly SectionGroup[]>(() => {
  const groups: SectionGroup[] = [];
  const byLabel = new Map<string | undefined, SectionGroup>();

  for (const section of props.sections) {
    const label = section.item.group;
    let group = byLabel.get(label);
    if (!group) {
      group = { label, items: [] };
      byLabel.set(label, group);
      groups.push(group);
    }
    group.items.push(section);
  }
  return groups;
});

const activeSection = computed<ResolvedSettingsSection | undefined>(() =>
  props.sections.find((s) => s.id === props.activeSectionId),
);

function handleSelect(sectionId: string, event: MouseEvent): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  emit('select', sectionId);
}
</script>

<template>
  <div class="octo-settings" data-testid="settings-view">
    <nav
      class="octo-settings-sidebar"
      aria-label="Settings sections"
      data-testid="settings-sidebar"
    >
      <div class="octo-settings-sidebar-header">
        <Heading :level="5">Settings</Heading>
      </div>

      <div class="octo-settings-nav-groups">
        <div
          v-for="group in groupedSections"
          :key="group.label ?? '__default__'"
          class="octo-settings-nav-group"
        >
          <div
            v-if="group.label"
            class="octo-settings-nav-group-label"
            :data-testid="`settings-group-${group.label}`"
          >
            {{ group.label }}
          </div>
          <ul class="octo-settings-nav-list">
            <li v-for="section in group.items" :key="section.id">
              <a
                class="octo-settings-nav-item"
                :class="{
                  'octo-settings-nav-item--active':
                    section.id === activeSection?.id,
                }"
                :href="`/settings/${encodeURIComponent(section.id)}`"
                :aria-current="
                  section.id === activeSection?.id ? 'page' : undefined
                "
                :data-testid="`settings-nav-${section.id}`"
                @click="handleSelect(section.id, $event)"
              >
                <span v-if="section.item.icon" class="octo-settings-nav-icon">
                  {{ section.item.icon }}
                </span>
                <span>{{ section.item.label }}</span>
              </a>
            </li>
          </ul>
        </div>
      </div>
    </nav>

    <section class="octo-settings-content" data-testid="settings-content">
      <component
        :is="activeSection.component"
        v-if="activeSection"
        :key="activeSection.id"
        :plugin-id="activeSection.pluginId"
        :shell="shell"
      />
    </section>
  </div>
</template>
