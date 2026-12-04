import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { fn } from 'storybook/test';
import { ref } from 'vue';
import IconButton from './IconButton.vue';
import type { IconButtonProps } from './IconButton.vue';

type IconButtonArgs = IconButtonProps & {
  palette: Record<string, string>;
  onClick: (event: MouseEvent) => void;
};

const variants = ['primary', 'default', 'outlined', 'subtle'] as const;
const sizes = ['medium', 'small'] as const;

const meta = {
  title: 'Components/IconButton',
  id: 'warmsea-icon-button',
  component: IconButton,
  parameters: {
    layout: 'padded',
  },
  argTypes: {
    label: {
      control: 'text',
      description: 'Required accessible name bound to aria-label.',
    },
    variant: { control: 'inline-radio', options: variants },
    size: { control: 'inline-radio', options: sizes },
    disabled: { control: 'boolean' },
    type: { control: 'select', options: ['button', 'submit', 'reset'] },
    palette: {
      control: 'object',
      description:
        'Playground-only CSS token palette. Empty inherits ocean; provide the complete relevant state group for a custom theme. Base-only overrides do not derive states.',
    },
    onClick: {
      control: false,
      description: 'Native click listener, logged in Actions.',
    },
  },
  args: {
    label: 'Send message',
    variant: 'subtle',
    size: 'medium',
    disabled: false,
    type: 'button',
    palette: {},
    onClick: fn<(event: MouseEvent) => void>(),
  },
} satisfies Meta<IconButtonArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { IconButton },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>IconButton demos</h1>
        <p>Compare every supported configuration on one page. These examples stay fixed; use the separate Playground to experiment with Controls.</p>

        <section id="icon-button-variants" aria-label="IconButton variants">
          <h2>Variants</h2>
          <p>Compare all four circular appearances: primary (Send message), default (Attach file), outlined (Filter results), and subtle (Close panel, default).</p>
          <div class="wui-story-row">
            <IconButton label="Send message" variant="primary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
            <IconButton label="Attach file" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </IconButton>
            <IconButton label="Filter results" variant="outlined">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
              </svg>
            </IconButton>
            <IconButton label="Close panel" variant="subtle">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </IconButton>
          </div>
        </section>

        <section id="icon-button-sizes" aria-label="IconButton sizes">
          <h2>Sizes</h2>
          <p>Compare medium (default, 32px circle with 16px icon) and small (24px circle with 14px icon).</p>
          <div class="wui-story-row">
            <IconButton label="Add attachment" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </IconButton>
            <IconButton label="Remove attachment" variant="default" size="small">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </IconButton>
          </div>
        </section>

        <section id="icon-button-states" aria-label="IconButton states">
          <h2>States</h2>
          <p tabindex="-1" data-testid="state-start">
            Hover, press, or Tab through enabled icon buttons. Disabled icon buttons are skipped.
            All variants share the same disabled appearance, without a visible border.
            Keyboard focus is shown through real interaction, not a simulated state prop.
          </p>
          <div class="wui-story-row">
            <IconButton label="Send draft" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
            <IconButton label="Send unavailable" variant="default" disabled>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
          </div>
        </section>

        <section id="icon-button-types" aria-label="IconButton types">
          <h2>Types</h2>
          <p>Type controls form behavior, not appearance.</p>
          <div class="wui-story-row">
            <IconButton label="Copy link" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
              </svg>
            </IconButton>
            <IconButton label="Submit query" type="submit" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
            <IconButton label="Reset query" type="reset" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </IconButton>
          </div>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { IconButton },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <h1>IconButton playground</h1>
        <p>Change props and the explicit local token palette in Controls. Supply complete state groups as described in Foundations / Customization; no local colors are derived automatically. Native clicks appear in Actions.</p>
        <section aria-label="Interactive IconButton">
          <div :style="args.palette">
            <IconButton
              :label="args.label"
              :variant="args.variant"
              :size="args.size"
              :disabled="args.disabled"
              :type="args.type"
              @click="args.onClick"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
          </div>
        </section>
      </main>
    `,
  }),
};

export const FormBehavior: Story = {
  tags: ['!dev'],
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { IconButton },
    setup: () => ({
      submits: ref(0),
      resets: ref(0),
    }),
    template: `
      <section class="wui-story" aria-label="IconButton form behavior">
        <form @submit.prevent="submits++" @reset="resets++">
          <label for="docs-message">Message</label>
          <input id="docs-message" name="message" value="Hello" />
          <div class="wui-story-row">
            <IconButton label="Preview message" variant="default">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
              </svg>
            </IconButton>
            <IconButton label="Send message" type="submit" variant="primary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </IconButton>
            <IconButton label="Reset message" type="reset" variant="outlined">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </IconButton>
          </div>
          <output aria-live="polite">Submissions: {{ submits }} / Resets: {{ resets }}</output>
        </form>
      </section>
    `,
  }),
};
