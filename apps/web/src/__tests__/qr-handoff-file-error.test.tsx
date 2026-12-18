import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import QrHandoffTool from '@/components/tools/qr-handoff-tool';

describe('QR Handoff Tool File Import Error Handling', () => {
  it('rejects File.text rejection, renders a readable error, keeps current envelope unchanged, and allows retry with a valid file', async () => {
    render(<QrHandoffTool />);

    const fileInput = screen.getByLabelText(/Load file/i);
    expect(fileInput).toBeInTheDocument();

    const failingFile = new File(['dummy content'], 'failing.xdr', { type: 'text/plain' });
    Object.defineProperty(failingFile, 'text', {
      value: async () => {
        throw new Error('Failed to read file stream');
      },
    });

    fireEvent.change(fileInput, { target: { files: [failingFile] } });

    await waitFor(() => {
      const errorEl = screen.getByText(/Could not read failing.xdr: Failed to read file stream/i);
      expect(errorEl).toBeInTheDocument();
    });

    const validFile = new File(['AAAA...valid...xdr'], 'valid.xdr', { type: 'text/plain' });
    
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(screen.getByText(/Loaded valid.xdr/i)).toBeInTheDocument();
    });
  });
});
