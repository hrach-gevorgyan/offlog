<script lang="ts">
  import { ICON } from '../shared/iconPaths';

  interface Props {
    // The task-pin mark; desktop views use this, never their own pin path.
    size?: number;
    filled?: boolean;
    stroked?: boolean; // CardDetail's toggle button keeps an outline even when unfilled
  }

  let { size = 11, filled = true, stroked = false }: Props = $props();
</script>

<svg viewBox="0 0 24 24" width={size} height={size}
  fill={filled ? 'currentColor' : 'none'}
  stroke={stroked ? 'currentColor' : 'none'}
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  {@html ICON.pin}
</svg>
