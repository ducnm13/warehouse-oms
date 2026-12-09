import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Sidebar from "./Sidebar";
import Header from "./Header";
import GuidedTour from "./GuidedTour";
import { User } from "../types";

interface LayoutProps {
	children: React.ReactNode;
	user: User | null;
	onLogout: () => void;
}

const Layout = ({ children, user, onLogout }: LayoutProps) => {
	const [sidebarOpen, setSidebarOpen] = useState(false);
	const navigate = useNavigate();

	useEffect(() => {
		const handleF1 = (event: KeyboardEvent) => {
			if (event.key !== "F1" || event.defaultPrevented) return;
			event.preventDefault();
			navigate("/user-guide");
		};
		document.addEventListener("keydown", handleF1);
		return () => document.removeEventListener("keydown", handleF1);
	}, [navigate]);

	return (
		<div className="erp-shell flex h-screen overflow-hidden bg-[#f4f7fe]">
			<Sidebar
				sidebarOpen={sidebarOpen}
				setSidebarOpen={setSidebarOpen}
				role={user?.role}
				permissions={user?.permissions}
				onLogout={onLogout}
			/>

			<div className="relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden">
				<Header
					sidebarOpen={sidebarOpen}
					setSidebarOpen={setSidebarOpen}
					user={user}
					onLogout={onLogout}
				/>

				<main className="flex-1" data-tour="main">
					<div className="mx-auto max-w-screen-2xl px-4 pb-8 pt-5 md:px-6 lg:px-8">
						{children}
					</div>
				</main>

				<footer className="shrink-0 border-t border-[#e9edf7] bg-white px-4 py-4 text-center text-[11.5px] font-medium text-[#98a2b3]">
					Challenge ERP v2.1.2 · © {new Date().getFullYear()} Công ty TNHH Sản
					xuất Thương mại Dịch vụ Challenge - Developed by{" "}
					<a
						href="https://www.facebook.com/ducnm13/"
						target="_blank"
						rel="noopener noreferrer"
						className="text-blue-500 hover:underline"
					>
						NMD with love ❤️
					</a>
				</footer>
			</div>
			<GuidedTour user={user} />
		</div>
	);
};

export default Layout;
