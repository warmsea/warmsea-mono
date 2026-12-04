import {
  createReef,
  definePlugin,
  defineService,
  defineSlot,
} from '@warmsea/reef';

const greeterService = defineService<{ greet(name: string): string }>(
  'greeter',
);
const commandSlot = defineSlot<{ name: string; run(): string }>('commands');

const greeterPlugin = definePlugin({
  id: 'greeter',
  provides: [greeterService],
  activate(ctx) {
    ctx.provide(greeterService, {
      greet: (name) => `Hello, ${name}!`,
    });
  },
});

const helloCommandPlugin = definePlugin({
  id: 'hello-command',
  requires: [greeterService],
  contributesTo: [commandSlot],
  activate(ctx) {
    const greeter = ctx.require(greeterService);
    ctx.inject(commandSlot, {
      name: 'hello',
      run: () => greeter.greet('reef'),
    });
  },
});

const reef = createReef();
await reef.loadAll([helloCommandPlugin, greeterPlugin]);

const commands = reef.slot(commandSlot).entries();
if (commands.length !== 1 || commands[0]?.value.run() !== 'Hello, reef!') {
  throw new Error('Unexpected command slot output.');
}

await reef.dispose();
