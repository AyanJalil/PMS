const Loader = ({ fullScreen = true }: { fullScreen?: boolean }) => {
  const ring = (
    <div className="h-12 w-12 animate-spin rounded-full border-4 border-solid border-primary border-t-transparent"></div>
  );

  if (!fullScreen) return ring;

  return (
    <div className="flex h-screen items-center justify-center">{ring}</div>
  );
};

export default Loader;
