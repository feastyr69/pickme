import GroupsHeader from "./GroupsHeader";
import AppFooter from "../../components/AppFooter";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <GroupsHeader />
      {children}
      <AppFooter />
    </>
  );
}
