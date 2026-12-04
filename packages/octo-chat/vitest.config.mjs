import vue from '@vitejs/plugin-vue';

export default {
  plugins: [vue()],
  test: {
    include: ['tests/**/*.test.ts'],
  },
};
