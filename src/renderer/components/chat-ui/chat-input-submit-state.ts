import type { ChatStatus } from 'ai';

type ChatInputSubmitState = {
  disabled: boolean;
  showSecondaryStop: boolean;
  status?: ChatStatus;
};

export function getChatInputSubmitState(
  status: ChatStatus | undefined,
  hasPendingInput: boolean,
  locked = false,
): ChatInputSubmitState {
  if (locked) {
    if (status === 'streaming') {
      return {
        disabled: false,
        showSecondaryStop: false,
        status: 'streaming',
      };
    }

    return {
      disabled: true,
      showSecondaryStop: false,
      status: status === 'error' ? 'ready' : status,
    };
  }

  if (status === 'streaming') {
    return {
      disabled: false,
      showSecondaryStop: hasPendingInput,
      status: hasPendingInput ? 'ready' : 'streaming',
    };
  }

  if (status === 'submitted' && hasPendingInput) {
    return {
      disabled: false,
      showSecondaryStop: false,
      status: 'ready',
    };
  }

  return {
    disabled: !hasPendingInput,
    showSecondaryStop: false,
    status: status === 'error' ? 'ready' : status,
  };
}
