declare module 'connect-pg-simple' {
  const pgSession: (session: any) => new (options?: any) => any;
  export default pgSession;
}
