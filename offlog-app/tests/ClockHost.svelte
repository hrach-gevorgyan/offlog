<script lang="ts">
  import { fmtTime } from '../src/lib/utils';
  let { at }: { at: Date } = $props();
</script>
<p>{fmtTime(at)}</p>
