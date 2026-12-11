// MIT. Account-free marker for the localnet Wallet Standard rehearsal.
// With zero accounts the loader supplies the data length and bytes immediately.
unsigned long entrypoint(const unsigned char *input) {
    const unsigned long *header = (const unsigned long *)input;
    return header[0] == 0 && header[1] == 1 && input[16] == 1 ? 0 : 1;
}
