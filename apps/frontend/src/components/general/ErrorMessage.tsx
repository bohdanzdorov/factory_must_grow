export function ErrorMessage({ error }: { error: Error }) {
  return (
    <p
      className="border border-fault/60 border-l-4 border-l-fault bg-fault-wash px-3 py-2 text-sm text-fault"
      role="alert"
    >
      {error.message}
    </p>
  );
}
