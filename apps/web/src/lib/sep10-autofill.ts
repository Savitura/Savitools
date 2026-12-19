export interface Sep10ValidateFormState {
  challengeXdr: string;
  serverAccountId: string;
  clientAccountId: string;
  network: 'testnet' | 'mainnet';
  homeDomain: string;
  webAuthDomain: string;
}

export interface Sep10SignFormState {
  challengeXdr: string;
  clientKeypair: string;
  clientDomainKeypair: string;
}

export interface Sep10FetchInputs {
  account: string;
  network: 'testnet' | 'mainnet';
  homeDomain: string;
}

export interface Sep10ChallengeResult {
  challenge: { xdr: string; sourceAccount: string };
}

/**
 * Challenge-owned fields only. Everything else (e.g. webAuthDomain) is taken
 * from `prev`, the latest state, so edits made while the request was in flight
 * survive. Call this from a functional setState updater.
 */
export function autofillValidateForm(
  prev: Sep10ValidateFormState,
  result: Sep10ChallengeResult,
  fetchInputs: Sep10FetchInputs,
): Sep10ValidateFormState {
  return {
    ...prev,
    challengeXdr: result.challenge.xdr,
    serverAccountId: result.challenge.sourceAccount,
    clientAccountId: fetchInputs.account,
    network: fetchInputs.network,
    homeDomain: fetchInputs.homeDomain,
  };
}

export function autofillSignForm(
  prev: Sep10SignFormState,
  result: Sep10ChallengeResult,
): Sep10SignFormState {
  return { ...prev, challengeXdr: result.challenge.xdr };
}
