<script lang="ts">
  // Binds the editor's value the way the app's screens do, reporting each
  // write synchronously.
  import MarkdownEditor from '../src/lib/shared/MarkdownEditor.svelte';
  import { watch } from '../src/lib/watch.svelte';

  interface Props {
    initial: string;
    onvalue: (v: string) => void;
    placeholderText?: string;
    onLink?: ((url: string) => void) | null;
  }
  let { initial, onvalue, placeholderText = '', onLink = null }: Props = $props();
  let value = $state('');
  watch(() => initial, () => { value = initial; });
</script>

<MarkdownEditor bind:value={() => value, (v) => { value = v; onvalue(v); }} {placeholderText} {onLink} />
