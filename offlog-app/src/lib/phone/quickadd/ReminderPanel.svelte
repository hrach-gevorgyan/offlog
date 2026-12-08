<script lang="ts">
  // Quick add's Reminder panel: the same picker as the task screen.
  import ReminderPicker from '../task/ReminderPicker.svelte';

  interface Props {
    // An ISO instant, or null for none.
    value: string | null;
    dueDate?: string | null;
    onpick?: (detail: string) => void;
  }

  let { value, dueDate = null, onpick }: Props = $props();

  // '' means no reminder.
</script>

<ReminderPicker {value} {dueDate} onset={(v) => onpick?.(v)} />
