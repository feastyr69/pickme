import AppFooter from "../../components/AppFooter";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <AppFooter />
    </>
  );
}
