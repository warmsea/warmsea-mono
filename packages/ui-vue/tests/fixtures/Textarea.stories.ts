import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { ref } from 'vue';
import { Button, Textarea } from '../../src';
import './contract.css';

export default {
  title: 'Contracts/Textarea',
  id: 'wui-contract-textarea',
  tags: ['!dev', '!autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export const Forms: StoryObj = {
  render: () => ({
    components: { Button, Textarea },
    setup() {
      const notes = ref('');
      const associated = ref('');
      const autoNotes = ref('');
      const fieldsetNotes = ref('Sea breeze');
      const fieldsetDisabled = ref(false);
      const submitted = ref('Not submitted');
      const updateCount = ref(0);

      function onUpdate(value: string) {
        notes.value = value;
        updateCount.value += 1;
      }

      function submitForm(event: Event) {
        submitted.value = String(
          new FormData(event.currentTarget as HTMLFormElement).get(
            'textareaNotes',
          ),
        );
      }

      return {
        notes,
        associated,
        autoNotes,
        fieldsetNotes,
        fieldsetDisabled,
        submitted,
        updateCount,
        onUpdate,
        submitForm,
      };
    },
    template: `<main class="wui-contract"><h1>Textarea contracts</h1>
    <section id="textarea-examples" aria-labelledby="textarea-title">
      <h2 id="textarea-title">Textarea examples</h2>
      <form
        id="textarea-form"
        @submit.prevent="submitForm"
        @reset.prevent="notes = ''"
      >
        <Textarea
          :model-value="notes"
          label="Textarea notes"
          name="textareaNotes"
          required
          help-text="Enter destination notes."
          @update:model-value="onUpdate"
        />
        <Button type="submit">Submit textarea</Button>
        <Button type="reset">Reset textarea</Button>
        <output data-testid="textarea-submitted">{{ submitted }}</output>
        <output data-testid="textarea-updates">{{ updateCount }}</output>
      </form>
      <div class="row">
        <Textarea
          model-value="Stored coast notes"
          label="Textarea readonly"
          readonly
        />
        <Textarea
          model-value="Unavailable"
          label="Textarea disabled"
          disabled
        />
        <Textarea
          model-value=""
          label="Textarea invalid"
          error-text="Enter valid notes."
        />
        <Textarea
          v-model="associated"
          label="Associated textarea"
          form="textarea-form"
          name="associatedTextarea"
        />
        <Textarea
          v-model="autoNotes"
          label="Auto-resize textarea"
          auto-resize
          :rows="2"
          style="--wui-textarea-max-block-size: 10rem;"
        />
      </div>
      <div class="embedded-field-surface">
        <Textarea
          model-value="Embedded draft"
          appearance="embedded"
          label="Embedded textarea"
          help-text="Borderless inside a consumer surface."
        />
        <Textarea
          model-value=""
          appearance="embedded"
          label="Embedded invalid textarea"
          error-text="Outer surface owns the error border."
        />
      </div>
      <Button @click="fieldsetDisabled = !fieldsetDisabled"
        >Toggle textarea fieldset</Button
      >
      <fieldset :disabled="fieldsetDisabled">
        <legend>Textarea fieldset</legend>
        <Textarea v-model="fieldsetNotes" label="Fieldset notes" />
      </fieldset>
    </section>
    </main>`,
  }),
};
