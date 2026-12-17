import {
  autofillSignForm,
  autofillValidateForm,
  type Sep10SignFormState,
  type Sep10ValidateFormState,
} from '@/lib/sep10-autofill';

const mockResponse = {
  challenge: { xdr: 'AAAA-challenge-xdr', sourceAccount: 'GSERVER' },
};
const fetchInputs = {
  account: 'GCLIENT',
  network: 'mainnet' as const,
  homeDomain: 'example.org',
};

describe('SEP-10 challenge autofill', () => {
  it('populates the challenge-owned validate fields', () => {
    const empty: Sep10ValidateFormState = {
      challengeXdr: '',
      serverAccountId: '',
      clientAccountId: '',
      network: 'testnet',
      homeDomain: '',
      webAuthDomain: '',
    };
    expect(autofillValidateForm(empty, mockResponse, fetchInputs)).toEqual({
      challengeXdr: 'AAAA-challenge-xdr',
      serverAccountId: 'GSERVER',
      clientAccountId: 'GCLIENT',
      network: 'mainnet',
      homeDomain: 'example.org',
      webAuthDomain: '',
    });
  });

  it('keeps fields edited while the challenge was loading', () => {
    // State at click time was empty; the user then typed during the request.
    const latest: Sep10ValidateFormState = {
      challengeXdr: '',
      serverAccountId: '',
      clientAccountId: '',
      network: 'testnet',
      homeDomain: '',
      webAuthDomain: 'auth.typed-later.example',
    };
    const next = autofillValidateForm(latest, mockResponse, fetchInputs);
    expect(next.webAuthDomain).toBe('auth.typed-later.example');
    expect(next.challengeXdr).toBe('AAAA-challenge-xdr');
  });

  it('populates only the sign challenge and keeps keypairs typed meanwhile', () => {
    const latest: Sep10SignFormState = {
      challengeXdr: '',
      clientKeypair: 'SCLIENTSECRET',
      clientDomainKeypair: 'SDOMAINSECRET',
    };
    expect(autofillSignForm(latest, mockResponse)).toEqual({
      challengeXdr: 'AAAA-challenge-xdr',
      clientKeypair: 'SCLIENTSECRET',
      clientDomainKeypair: 'SDOMAINSECRET',
    });
  });
});
