export type PortInUse = (host: string, port: number, protocol: 'tcp' | 'udp') => boolean;
